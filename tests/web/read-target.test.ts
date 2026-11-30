import { expect, test, vi } from "vitest";
import { RuntimeRequestError } from "../../src/web/RuntimeResponse.ts";
import { ReadTarget } from "../../src/web/ReadTarget.ts";

test("overlapping faults read again after an older read and never replay a command", async () => {
  const first = Promise.withResolvers<string>();
  const latest = Promise.withResolvers<string>();
  const load = vi
    .fn()
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(latest.promise);
  const apply = vi.fn();
  const target = new ReadTarget({ load, apply, onSyncFailure: vi.fn() });
  const opening = target.read();
  await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
  const recoveries = [target.recover(), target.recover()];
  first.resolve("before the writes");
  await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  latest.resolve("both writes committed");
  await Promise.all([opening, ...recoveries]);
  expect(apply.mock.calls.at(-1)).toEqual(["both writes committed"]);
  expect(load).toHaveBeenCalledTimes(2);
});

test("an ordinary read gets one recovery; manual recovery never retries itself", async () => {
  const offline = new Error("offline");
  const load = vi.fn<() => Promise<string>>().mockRejectedValue(offline);
  const sync = vi.fn();
  const target = new ReadTarget({ load, apply: vi.fn(), onSyncFailure: sync });
  expect(await target.read()).toBeNull();
  expect(load).toHaveBeenCalledTimes(2);
  expect(sync).toHaveBeenLastCalledWith(true, offline);
  load.mockResolvedValue("back online");
  expect(await target.recover()).toBe("back online");
  expect(load).toHaveBeenCalledTimes(3);
  expect(sync).toHaveBeenLastCalledWith(false);
});

test.each(["success", "failure"])(
  "a late %s cannot replace or obscure a newer observation",
  async (outcome) => {
    const pending = Promise.withResolvers<string>();
    const apply = vi.fn();
    const sync = vi.fn();
    const target = new ReadTarget({
      load: () => pending.promise,
      apply,
      onSyncFailure: sync,
    });
    const read = target.read();
    await Promise.resolve();
    target.accept();
    if (outcome === "success") pending.resolve("old world");
    else pending.reject(new Error("old connection"));
    expect(await read).toBeNull();
    expect(apply).not.toHaveBeenCalled();
    expect(sync.mock.calls).toEqual([[false]]);
  },
);

test("a successful pre-fault read does not confirm a failed trailing recovery", async () => {
  const pending = Promise.withResolvers<string>();
  const load = vi
    .fn()
    .mockReturnValueOnce(pending.promise)
    .mockRejectedValueOnce(new Error("offline"));
  const target = new ReadTarget({
    load,
    apply: vi.fn(),
    onSyncFailure: vi.fn(),
  });
  const old = target.read();
  await Promise.resolve();
  const recovery = target.recover();
  pending.resolve("old world");
  expect(await recovery).toBeNull();
  await old;
});

test("activating a live target preserves a read queued before its effect", async () => {
  const load = vi.fn<() => Promise<string>>().mockResolvedValue("preview");
  const apply = vi.fn();
  const target = new ReadTarget({ load, apply, onSyncFailure: vi.fn() });

  const preview = target.read();
  target.activate();

  expect(await preview).toBe("preview");
  expect(load).toHaveBeenCalledOnce();
  expect(apply).toHaveBeenCalledWith("preview");
});

test("disposal discards callbacks and leaves a newly activated target's recovery intact", async () => {
  const old = Promise.withResolvers<string>();
  const current = Promise.withResolvers<string>();
  const trailing = Promise.withResolvers<string>();
  const load = vi
    .fn()
    .mockReturnValueOnce(old.promise)
    .mockReturnValueOnce(current.promise)
    .mockReturnValueOnce(trailing.promise);
  const apply = vi.fn();
  const sync = vi.fn();
  const target = new ReadTarget({ load, apply, onSyncFailure: sync });
  const abandoned = target.read();
  await Promise.resolve();
  target.dispose();
  target.activate();
  const active = target.read();
  await Promise.resolve();
  const recovery = target.recover();
  old.reject(new Error("old page"));
  await abandoned;
  current.resolve("before new fault");
  await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(3));
  trailing.resolve("current world");
  await Promise.all([active, recovery]);
  expect(apply.mock.calls).toEqual([["before new fault"], ["current world"]]);
  expect(sync.mock.calls).toEqual([[false], [false]]);
});

test("retargeting starts a new read without sharing the previous scope or its recovery", async () => {
  const pending = Promise.withResolvers<string>();
  const load = vi
    .fn()
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce("new scope");
  const apply = vi.fn();
  const target = new ReadTarget({ load, apply, onSyncFailure: vi.fn() });
  const oldRead = target.read();
  await Promise.resolve();
  const oldRecovery = target.recover();

  target.retarget();
  expect(await target.read()).toBe("new scope");
  pending.resolve("old scope");
  expect(await Promise.all([oldRead, oldRecovery])).toEqual([null, null]);
  expect(apply.mock.calls).toEqual([["new scope"]]);
  expect(load).toHaveBeenCalledTimes(2);

  target.dispose();
  target.retarget();
  expect(await target.read()).toBeNull();
  expect(load).toHaveBeenCalledTimes(2);
});

test("concurrent command failures recover the target while each write is sent only once", async () => {
  const pending = Promise.withResolvers<string>();
  const load = vi
    .fn()
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValue("both commits");
  const apply = vi.fn();
  const target = new ReadTarget({ load, apply, onSyncFailure: vi.fn() });
  const firstSend = vi.fn().mockRejectedValue(new Error("lost first receipt"));
  const secondSend = vi
    .fn()
    .mockRejectedValue(new Error("lost second receipt"));
  const first = target.command(firstSend).catch(() => undefined);
  await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
  const second = target.command(secondSend).catch(() => undefined);
  await Promise.resolve();
  pending.resolve("first commit");
  await Promise.all([first, second]);
  expect(firstSend).toHaveBeenCalledOnce();
  expect(secondSend).toHaveBeenCalledOnce();
  expect(apply).toHaveBeenLastCalledWith("both commits");
  expect(load).toHaveBeenCalledTimes(2);
});

test("a partial receipt cannot discard a full read required by an earlier failed command", async () => {
  const older = Promise.withResolvers<string>();
  const load = vi
    .fn()
    .mockReturnValueOnce(older.promise)
    .mockResolvedValue("both packages");
  const apply = vi.fn();
  const target = new ReadTarget({ load, apply, onSyncFailure: vi.fn() });
  const recovery = target.recover();
  await Promise.resolve();
  target.accept({ complete: false });
  older.resolve("only the failed command's package");
  expect(await recovery).toBe("both packages");
  expect(apply.mock.calls).toEqual([["both packages"]]);
});

test("a postreceipt read waits for fresh data even when an ordinary read was already in flight", async () => {
  const before = Promise.withResolvers<string>();
  const load = vi
    .fn()
    .mockReturnValueOnce(before.promise)
    .mockResolvedValue("after receipt");
  const apply = vi.fn();
  const target = new ReadTarget({ load, apply, onSyncFailure: vi.fn() });
  const opening = target.read();
  await Promise.resolve();
  target.accept({ complete: false });
  const postreceipt = target.read();
  before.resolve("before receipt");
  expect(await postreceipt).toBe("after receipt");
  expect(apply.mock.calls).toEqual([["after receipt"]]);
  await opening;
});

test("a fault arriving as a read settles still gets a new read", async () => {
  const fault = Promise.withResolvers<void>();
  const load = vi
    .fn()
    .mockResolvedValueOnce("before fault")
    .mockResolvedValue("after fault");
  let recovery: Promise<string | null> | undefined;
  const target = new ReadTarget({
    load,
    apply: (value: string) => {
      if (value === "before fault")
        void Promise.resolve().then(() => {
          recovery = target.recover();
          fault.resolve();
        });
    },
    onSyncFailure: vi.fn(),
  });
  await target.read();
  await fault.promise;
  expect(await recovery).toBe("after fault");
  expect(load).toHaveBeenCalledTimes(2);
});

test("a 150ms proxy outage heals on the bounded automatic read instead of exhausting both attempts", async () => {
  vi.useFakeTimers();
  try {
    const started = Date.now();
    const load = vi.fn(() =>
      Date.now() - started < 150
        ? Promise.reject(
            new RuntimeRequestError("Proxy unavailable", {
              kind: "http",
              status: 503,
            }),
          )
        : Promise.resolve("restored"),
    );
    const target = new ReadTarget({
      load,
      apply: vi.fn(),
      onSyncFailure: vi.fn(),
    });
    const read = target.read();
    await vi.advanceTimersByTimeAsync(200);
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(300);
    expect(await read).toBe("restored");
    expect(load).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});

test.each(["dispose", "accept", "manual"] as const)(
  "a delayed automatic read responds to %s",
  async (action) => {
    vi.useFakeTimers();
    try {
      const load = vi
        .fn<() => Promise<string>>()
        .mockRejectedValueOnce(
          new RuntimeRequestError("offline", { kind: "connection" }),
        )
        .mockResolvedValue("restored");
      const apply = vi.fn();
      const target = new ReadTarget({ load, apply, onSyncFailure: vi.fn() });
      const first = target.read();
      await vi.advanceTimersByTimeAsync(10);
      expect(load).toHaveBeenCalledTimes(1);
      if (action === "dispose") target.dispose();
      if (action === "accept") target.accept();
      if (action === "manual") {
        const manual = target.recover();
        await vi.advanceTimersByTimeAsync(0);
        expect(await manual).toBe("restored");
        expect(load).toHaveBeenCalledTimes(2);
      }
      await vi.advanceTimersByTimeAsync(500);
      await first;
      expect(load).toHaveBeenCalledTimes(action === "manual" ? 2 : 1);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  },
);

test("background refresh retries a transient outage once and coalesces invalidations during its wait", async () => {
  vi.useFakeTimers();
  try {
    const load = vi
      .fn<() => Promise<string>>()
      .mockRejectedValue(
        new RuntimeRequestError("Proxy offline", { kind: "http", status: 502 }),
      );
    const sync = vi.fn();
    const target = new ReadTarget({
      load,
      apply: vi.fn(),
      onSyncFailure: sync,
    });
    const refresh = target.refresh();
    await vi.advanceTimersByTimeAsync(20);
    const another = target.refresh();
    await vi.advanceTimersByTimeAsync(500);
    expect(await refresh).toBeNull();
    await another;
    expect(load).toHaveBeenCalledTimes(2);
    expect(sync).toHaveBeenLastCalledWith(
      true,
      expect.any(RuntimeRequestError),
    );
    await vi.advanceTimersByTimeAsync(5000);
    expect(load).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});

test("explicit recovery and commands stay immediate and never retry themselves", async () => {
  vi.useFakeTimers();
  try {
    const load = vi
      .fn<() => Promise<string>>()
      .mockRejectedValue(
        new RuntimeRequestError("Proxy offline", { kind: "http", status: 504 }),
      );
    const target = new ReadTarget({
      load,
      apply: vi.fn(),
      onSyncFailure: vi.fn(),
    });
    expect(await target.recover()).toBeNull();
    expect(load).toHaveBeenCalledTimes(1);
    const send = vi.fn().mockRejectedValue(new Error("write response lost"));
    await expect(target.command(send)).rejects.toThrow("write response lost");
    expect(send).toHaveBeenCalledOnce();
    expect(load).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

test.each([
  ["connection", undefined, true],
  ["http", 502, true],
  ["http", 503, true],
  ["http", 504, true],
  ["unreadable_response", 503, true],
  ["http", 400, false],
  ["runtime", 503, false],
  ["protocol", 200, false],
] as const)(
  "automatic recovery delay eligibility: %s / %s",
  async (kind, status, delayed) => {
    vi.useFakeTimers();
    try {
      const load = vi
        .fn<() => Promise<string>>()
        .mockRejectedValueOnce(
          new RuntimeRequestError("read failed", {
            kind,
            ...(status === undefined ? {} : { status }),
          }),
        )
        .mockResolvedValue("fresh");
      const target = new ReadTarget({
        load,
        apply: vi.fn(),
        onSyncFailure: vi.fn(),
      });
      const read = target.read();
      await vi.advanceTimersByTimeAsync(0);
      expect(load).toHaveBeenCalledTimes(delayed ? 1 : 2);
      await vi.advanceTimersByTimeAsync(450);
      expect(await read).toBe("fresh");
      expect(load).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  },
);

test("a background invalidation queued before the first failure shares its one recovery budget", async () => {
  vi.useFakeTimers();
  try {
    const first = Promise.withResolvers<string>();
    const load = vi
      .fn<() => Promise<string>>()
      .mockReturnValueOnce(first.promise)
      .mockRejectedValue(
        new RuntimeRequestError("Proxy offline", { kind: "http", status: 503 }),
      );
    const target = new ReadTarget({
      load,
      apply: vi.fn(),
      onSyncFailure: vi.fn(),
    });
    const read = target.read();
    await vi.advanceTimersByTimeAsync(0);
    const refresh = target.refresh();
    first.reject(
      new RuntimeRequestError("Proxy offline", { kind: "http", status: 503 }),
    );
    await vi.advanceTimersByTimeAsync(1000);
    await Promise.all([read, refresh]);
    expect(load).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});
