import { expect, type Page, type Request, type Route } from "@playwright/test";
import { createServer, type Server, type ServerResponse } from "node:http";
import { test } from "../support/isolatedRuntimeTest.ts";
import { installObservationProbe } from "./observationProbe.ts";
import type { V1PlayCallChainView, V1Request } from "../../src/protocol/v1.ts";

test.use({ runtimeScope: "play-sync-recovery" });
let provider: Server;
let providerUrl = "";
let heldResponse: ServerResponse | null = null;
let hold = false;
let rejectModel = false;
let providerCalls = 0;

function textFrame(text: string): string {
  return `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`;
}

function finish(
  response: ServerResponse,
  text = "The committed reply is visible.",
): void {
  if (!response.headersSent)
    response.writeHead(200, { "content-type": "text/event-stream" });
  response.end(
    textFrame(text) +
      `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\n` +
      "data: [DONE]\n\n",
  );
}

test.beforeAll(async () => {
  provider = createServer((request, response) => {
    request.resume();
    request.on("end", () => {
      providerCalls++;
      if (rejectModel) {
        response.writeHead(503, { "content-type": "application/json" });
        response.end(
          JSON.stringify({
            error: {
              message: "Fixture rate limit",
              code: "rate_limit_exceeded",
            },
          }),
        );
      } else if (hold) heldResponse = response;
      else finish(response);
    });
  });
  await new Promise<void>((resolve) =>
    provider.listen(0, "127.0.0.1", resolve),
  );
  const address = provider.address();
  if (address === null || typeof address === "string")
    throw new Error("Missing provider port");
  providerUrl = `http://127.0.0.1:${address.port}/v1`;
});

test.afterAll(async () => {
  heldResponse?.destroy();
  await new Promise<void>((resolve, reject) =>
    provider.close((error) => (error ? reject(error) : resolve())),
  );
});

test.beforeEach(async ({ page }) => {
  hold = false;
  rejectModel = false;
  providerCalls = 0;
  heldResponse = null;
  await page.addInitScript(installObservationProbe);
});

test("unsent play action and note survive world switches and reload, then clear on accepted send", async ({
  page,
}) => {
  const first = await prepareWorld(page, "Local input draft first");
  const action = page.getByLabel("Your action", { exact: true });
  const text = "Draft before navigation";
  const noteText = "Describe the door briefly";
  await action.fill(text);
  await page.getByLabel("More", { exact: true }).click();
  await page
    .getByRole("button", { name: "One-turn request", exact: true })
    .click();
  const note = page.getByRole("textbox", { name: "One-turn request text" });
  await note.fill(noteText);
  const second = await prepareWorld(page, "Local input draft second");
  expect(second).not.toBe(first);
  await expect(action).toHaveValue("");
  await action.fill("Another world's draft");
  await page.goto(`/#/world/${first}`);
  await expect(action).toHaveValue(text);
  await expect(note).toHaveValue(noteText);
  await page.reload();
  await expect(action).toHaveValue(text);
  await expect(note).toHaveValue(noteText);
  expect(providerCalls).toBe(0);
  await page
    .getByRole("button", { name: "Send action from a fresh context" })
    .click();
  await expect(action).toHaveValue("");
  await expect(note).toHaveCount(0);
  await page.reload();
  await expect(action).toHaveValue("");
  await page.goto(`/#/world/${second}`);
  await expect(action).toHaveValue("Another world's draft");
  expect(providerCalls).toBe(1);
});

test("a play observation gap recovers live text without losing the draft or writing again", async ({
  page,
}) => {
  const worldId = await prepareWorld(page, "Missing play observation snapshot");
  const draft = page.getByLabel("Your action", { exact: true });
  await draft.fill("Keep this action draft.");
  hold = true;
  const run = runtime<V1PlayCallChainView>(page, {
    type: "play.chain.start",
    worldId,
    chainId: "play-observation-gap",
    exchangeId: "play-gap-exchange",
    playerText: "Wait beside the door.",
  });
  const initialText = "Alex raises a hand.";
  const missedText = " Alex unlocks the door.";
  const finalText = " The door opens.";
  const running = page.getByRole("button", { name: "Cancel generation" });
  const observationCount = () =>
    page.evaluate(() =>
      (
        window as unknown as { playObservationCount(): number }
      ).playObservationCount(),
    );
  const requests: V1Request["type"][] = [];
  try {
    await expect.poll(() => heldResponse !== null).toBe(true);
    const response = heldResponse!;
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.write(textFrame(initialText));
    await expect(page.getByText(initialText, { exact: true })).toBeVisible();
    await expect(running).toBeVisible();
    const opened = await observationCount();
    page.on("request", (request) => {
      if (!request.url().endsWith("/api/runtime/v1")) return;
      const input = (request.postDataJSON() as { request: V1Request }).request;
      requests.push(input.type);
    });
    await page.evaluate((text) => {
      (
        window as unknown as { skipPlayDeltaSequence(text: string): void }
      ).skipPlayDeltaSequence(text);
    }, missedText);
    response.write(textFrame(missedText));
    await expect.poll(observationCount).toBe(opened + 1);
    await expect(
      page.getByText(initialText + missedText, { exact: true }),
    ).toBeVisible();
    await expect(running).toBeVisible();
    await expect(draft).toHaveValue("Keep this action draft.");
    finish(response, finalText);
    heldResponse = null;
    const result = await run;
    expect(result.status).toBe("ready");
    expect(result.events.filter(({ kind }) => kind === "player")).toHaveLength(
      1,
    );
    expect(
      result.events.filter(({ kind }) => kind === "assistant"),
    ).toHaveLength(1);
    await expect(
      page.getByText(initialText + missedText + finalText, { exact: true }),
    ).toBeVisible();
    await expect(running).toHaveCount(0);
    await expect(draft).toHaveValue("Keep this action draft.");
    expect(providerCalls).toBe(1);
    expect(
      requests.filter(
        (type) =>
          type !== "world.read" &&
          type !== "world.play-decorations.read" &&
          type !== "story-image.list",
      ),
    ).toEqual([]);
  } finally {
    if (heldResponse !== null) {
      finish(heldResponse, finalText);
      heldResponse = null;
      await run;
    }
  }
});

test("returning to a mobile-sized page replaces a silent observation before the next action", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepareWorld(page, "Mobile observation resume");
  const draft = page.getByLabel("Your action", { exact: true });
  await draft.fill("I open the door.");
  await page
    .getByRole("button", {
      name: "Send action from a fresh context",
      exact: true,
    })
    .click();
  await expect(
    page.getByText("The committed reply is visible.", { exact: true }),
  ).toBeVisible();
  await expect(draft).toHaveValue("");
  await draft.fill("I step through the door.");
  const observationCount = () =>
    page.evaluate(() =>
      (
        window as unknown as { playObservationCount(): number }
      ).playObservationCount(),
    );
  const initialCount = await observationCount();
  await page.evaluate(() => {
    (
      window as unknown as { silencePlayObservation(): void }
    ).silencePlayObservation();
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    document.dispatchEvent(new Event("visibilitychange"));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(observationCount).toBe(initialCount + 1);
  await expect(draft).toHaveValue("I step through the door.");
  hold = true;
  await page
    .getByRole("button", { name: "Append action", exact: true })
    .click();
  try {
    await expect.poll(() => heldResponse !== null).toBe(true);
    const response = heldResponse!;
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.write(textFrame("The next reply is still streaming."));
    await expect(
      page.getByText("I step through the door.", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("The next reply is still streaming.", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Cancel generation" }),
    ).toBeVisible();
    expect(providerCalls).toBe(2);
    finish(response, " This is the final part.");
    heldResponse = null;
    await expect(
      page.getByText(
        "The next reply is still streaming. This is the final part.",
        { exact: true },
      ),
    ).toBeVisible();
    expect(providerCalls).toBe(2);
  } finally {
    if (heldResponse !== null) {
      finish(heldResponse);
      heldResponse = null;
    }
  }
});

for (const observe of [true, false]) {
  test(`a lost play receipt recovers without a second write (${observe ? "with SSE evidence" : "without SSE"})`, async ({
    page,
  }) => {
    const worldId = await prepareWorld(
      page,
      observe ? "Lost play receipt with SSE" : "Lost play receipt without SSE",
    );
    if (!observe) await interruptObservation(page, true);
    const reply = page
      .locator(".call-chain-assistant.is-completed.is-narrative")
      .getByText("The committed reply is visible.", { exact: true });
    let writes = 0;
    let inspections = 0;
    let receiptDropped = false;
    let receiptAbortCompleted = false;
    let recoveryReads = 0;
    let committedExchange = "";
    await page.route("**/api/runtime/v1", async (route) => {
      const input = runtimeInput(route);
      if (input?.type === "play.chain.inspect") inspections++;
      if (input?.type !== "play.chain.start") return route.continue();
      writes++;
      const response = await route.fetch();
      const body = (await response.json()) as { result: V1PlayCallChainView };
      expect(body.result.status).toBe("ready");
      const player = body.result.events.find(
        (event) => event.kind === "player",
      );
      expect(player?.committedHead).toBeTruthy();
      committedExchange = input.exchangeId;
      expect(player?.kind === "player" && player.exchangeId).toBe(
        committedExchange,
      );
      if (observe) {
        // Seeing live text is not terminal SSE confirmation. Wait for the
        // committed narrative and cleared generation progress while the
        // HTTP receipt is still held, before deliberately losing that receipt.
        await expect(reply).toBeVisible();
        await expect(
          page.getByRole("button", { name: "Cancel generation", exact: true }),
        ).toHaveCount(0);
      }
      receiptDropped = true;
      await route.abort("failed");
      receiptAbortCompleted = true;
    });
    page.on("request", (request) => {
      if (receiptDropped && isPlayRead(request)) recoveryReads++;
    });
    const input = page.getByLabel("Your action", { exact: true });
    await input.fill("I open the door.");
    await page
      .getByRole("button", {
        name: "Send action from a fresh context",
        exact: true,
      })
      .click();
    await expect(
      page.getByText("The committed reply is visible.", { exact: true }),
    ).toBeVisible();
    // SSE can clear the input while the intercepted HTTP receipt is still
    // awaiting its own proof of the visible reply. Do not reload or confirm
    // recovery until the deliberate lost receipt has actually reached the UI.
    await expect.poll(() => receiptAbortCompleted).toBe(true);
    await expect(input).toHaveValue("");
    await expect(
      page.getByRole("button", { name: "Continue story", exact: true }),
    ).toBeEnabled();
    await expect(
      page.locator(".call-chain-failure, .play-call-failure"),
    ).toHaveCount(0);
    if (observe) {
      await expect(
        page.getByText("Temporarily unable to sync", { exact: true }),
      ).toHaveCount(0);
      expect(recoveryReads).toBe(0);
    } else {
      // The command is confirmed through a canonical read even while its
      // observation connection is explicitly unavailable.
      await expect.poll(() => recoveryReads).toBeGreaterThan(0);
    }
    expect(inspections).toBe(0);
    expect(writes).toBe(1);
    expect(providerCalls).toBe(1);
    const chain = await runtime<V1PlayCallChainView>(page, {
      type: "play.chain.inspect",
      worldId,
    });
    expect(
      chain.events.filter(
        (event) =>
          event.kind === "player" && event.exchangeId === committedExchange,
      ),
    ).toHaveLength(1);
    await page.reload();
    await expect(
      page.getByText("The committed reply is visible.", { exact: true }),
    ).toBeVisible();
    expect(writes).toBe(1);
  });
}

test("a lost continuation receipt uses the exact generation and never starts fresh", async ({
  page,
}) => {
  const worldId = await prepareWorld(page, "Lost no-action continuation");
  const input = page.getByLabel("Your action", { exact: true });
  await input.fill("I open the door.");
  await page
    .getByRole("button", {
      name: "Send action from a fresh context",
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("button", { name: "Continue story", exact: true }),
  ).toBeEnabled();
  let writes = 0;
  let exchangeId = "";
  await page.route("**/api/runtime/v1", async (route) => {
    const input = runtimeInput(route);
    if (input?.type !== "play.chain.append") return route.continue();
    writes++;
    exchangeId = input.exchangeId;
    expect(input.playerText).toBe("");
    const result = (await (await route.fetch()).json()) as {
      result: V1PlayCallChainView;
    };
    expect(result.result.status).toBe("ready");
    await route.abort("failed");
  });
  await page
    .getByRole("button", { name: "Continue story", exact: true })
    .click();
  await expect.poll(() => providerCalls).toBe(2);
  await expect(
    page.getByRole("button", { name: "Continue story", exact: true }),
  ).toBeEnabled();
  await expect(
    page.locator(".world-feedback.error,.play-call-failure"),
  ).toHaveCount(0);
  await input.fill("I speak again.");
  await expect(
    page.getByRole("button", { name: "Append action", exact: true }),
  ).toBeEnabled();
  const chain = await runtime<V1PlayCallChainView>(page, {
    type: "play.chain.inspect",
    worldId,
  });
  expect(
    chain.events.filter(
      (event) =>
        event.kind === "assistant" &&
        event.generationStart?.exchangeId === exchangeId,
    ),
  ).toHaveLength(1);
  expect(writes).toBe(1);
});

test("a terminal observation failure offers a read and reconnect while generation is still running", async ({
  page,
}) => {
  const worldId = await prepareWorld(page, "Closed play observation");
  hold = true;
  const run = runtime(page, {
    type: "play.chain.start",
    worldId,
    chainId: "closed-observer",
    exchangeId: "closed-exchange",
    playerText: "Wait beside the door.",
  });
  await expect.poll(() => heldResponse !== null).toBe(true);
  await expect(
    page.getByRole("button", { name: "Cancel generation", exact: true }),
  ).toBeVisible();
  const reads = watchWorldReads(page);
  await interruptObservation(page, true);
  await expect(
    page.getByText("Temporarily unable to sync", { exact: true }),
  ).toBeVisible();
  await expect.poll(() => reads.count).toBe(1);
  await expect(
    page.getByRole("button", { name: "Cancel generation", exact: true }),
  ).toBeVisible();
  await expect(
    page.locator(".call-chain-failure, .play-call-failure"),
  ).toHaveCount(0);
  finish(heldResponse!);
  heldResponse = null;
  await run;
  await page.getByRole("button", { name: "Reload", exact: true }).click();
  await expect(
    page.getByText("The committed reply is visible.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Temporarily unable to sync", { exact: true }),
  ).toHaveCount(0);
  expect(providerCalls).toBe(1);
});

for (const late of ["success", "failure"] as const)
  test(`a late ${late} from an outage read cannot overwrite a newer observation`, async ({
    page,
  }) => {
    const worldId = await prepareWorld(page, `Late play ${late}`);
    hold = true;
    const run = runtime(page, {
      type: "play.chain.start",
      worldId,
      chainId: `late-${late}`,
      exchangeId: `late-${late}-exchange`,
      playerText: "Wait for the answer.",
    });
    await expect.poll(() => heldResponse !== null).toBe(true);
    await expect(
      page.getByRole("button", { name: "Cancel generation", exact: true }),
    ).toBeVisible();
    let release!: () => void;
    let captured = false;
    await page.route("**/api/runtime/v1/observation?**", async (route) => {
      if (runtimeInput(route)?.type !== "world.read") return route.continue();
      if (captured) return route.continue();
      const stale = await route.fetch();
      captured = true;
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      if (late === "success") await route.fulfill({ response: stale });
      else await route.abort("failed");
    });
    await interruptObservation(page, false);
    await expect.poll(() => captured).toBe(true);
    finish(heldResponse!);
    heldResponse = null;
    await run;
    await expect(
      page.getByText("The committed reply is visible.", { exact: true }),
    ).toBeVisible();
    const deliveryFilter = (request: Request) => isPlayRead(request);
    const delivered =
      late === "success"
        ? page.waitForEvent("requestfinished", { predicate: deliveryFilter })
        : page.waitForEvent("requestfailed", { predicate: deliveryFilter });
    release();
    await delivered;
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    await expect(
      page.getByRole("button", { name: "Continue story", exact: true }),
    ).toBeEnabled();
    await expect(
      page.getByText("Temporarily unable to sync", { exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Cancel generation", exact: true }),
    ).toHaveCount(0);
    // Stream hydration and post-fault freshness reads can overlap here.
    // The stable-stream case below separately asserts one recovery per outage.
    expect(providerCalls).toBe(1);
  });

test("repeated disconnect notices schedule one recovery while the world and stream stay unchanged", async ({
  page,
}) => {
  await prepareWorld(page, "Stable play recovery count");
  const input = page.getByLabel("Your action", { exact: true });
  await input.fill("Keep this action draft.");
  let reads = 0;
  let release!: () => void;
  let captured = false;
  await page.route("**/api/runtime/v1/observation?**", async (route) => {
    if (runtimeInput(route)?.type !== "world.read") return route.continue();
    reads++;
    if (captured) return route.continue();
    const response = await route.fetch();
    captured = true;
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    await route.fulfill({ response });
  });
  // Duplicate notices for one failed fetch must not be confused with a
  // genuine second outage after the reconnection has opened.
  await expect
    .poll(() =>
      page.evaluate(() =>
        (
          window as unknown as { isPlayObservationReady(): boolean }
        ).isPlayObservationReady(),
      ),
    )
    .toBe(true);
  await page.evaluate(() => {
    const probe = window as unknown as {
      interruptPlayObservation(terminal: boolean): void;
    };
    probe.interruptPlayObservation(false);
    probe.interruptPlayObservation(false);
  });
  await expect.poll(() => captured).toBe(true);
  const delivered = page.waitForEvent("requestfinished", {
    predicate: isPlayRead,
  });
  release();
  await delivered;
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  expect(reads).toBe(1);
  expect(providerCalls).toBe(0);
  await expect(input).toHaveValue("Keep this action draft.");
  await expect(
    page.getByText("Temporarily unable to sync", { exact: true }),
  ).toHaveCount(0);
});

test("initial world read failure retries once and manual recovery only reads", async ({
  page,
}) => {
  await prepareWorld(page, "Initial play read", false);
  let offline = true;
  let reads = 0;
  let writes = 0;
  await page.route("**/api/runtime/v1/observation?**", async (route) => {
    if (isPlayRead(route.request())) {
      reads++;
      if (offline) return route.abort("failed");
    }
    await route.continue();
  });
  await page.route("**/api/runtime/v1/events?**", (route) =>
    offline
      ? route.fulfill({ status: 403, body: "offline" })
      : route.continue(),
  );
  await page.route("**/api/runtime/v1", async (route) => {
    const input = runtimeInput(route);
    if (
      input?.type === "play.chain.start" ||
      input?.type === "play.chain.append"
    )
      writes++;
    await route.continue();
  });
  await page
    .getByRole("button", { name: "Open world: Initial play read", exact: true })
    .click();
  await expect(
    page.getByText("Temporarily unable to sync", { exact: true }),
  ).toBeVisible();
  // A stopped stream can show the shared notice before the bounded retry ends.
  await expect.poll(() => reads).toBeGreaterThanOrEqual(2);
  expect(reads).toBeLessThanOrEqual(3);
  offline = false;
  await page.getByRole("button", { name: "Reload", exact: true }).click();
  await expect(page.getByLabel("Your action", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Temporarily unable to sync", { exact: true }),
  ).toHaveCount(0);
  expect(reads).toBeGreaterThanOrEqual(3);
  expect(writes).toBe(0);
});

test("a confirmed Runtime interruption retains its supported resend action", async ({
  page,
}) => {
  await prepareWorld(page, "Interrupted play recovery");
  rejectModel = true;
  let writes = 0;
  await page.route("**/api/runtime/v1", async (route) => {
    if (runtimeInput(route)?.type !== "play.chain.start")
      return route.continue();
    writes++;
    const response = await route.fetch();
    expect(
      ((await response.json()) as { result: V1PlayCallChainView }).result
        .status,
    ).toBe("interrupted");
    await route.abort("failed");
  });
  await page.getByLabel("Your action", { exact: true }).fill("I knock.");
  await page
    .getByRole("button", {
      name: "Send action from a fresh context",
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("button", { name: "Resend request", exact: true }),
  ).toBeEnabled();

  expect(writes).toBe(1);
  expect(providerCalls).toBe(1);
});

for (const late of ["success", "failure"] as const)
  test(`switching worlds discards a late ${late} from the previous world's recovery`, async ({
    page,
  }) => {
    const oldTitle = `Switch play ${late} old`;
    const nextTitle = `Switch play ${late} next`;
    const oldId = await prepareWorld(page, oldTitle, false);
    await prepareWorld(page, nextTitle, false);
    await page
      .getByRole("button", { name: `Open world: ${oldTitle}`, exact: true })
      .click();
    await expect(page.getByLabel("Your action", { exact: true })).toBeVisible();
    let release!: () => void;
    let captured = false;
    await page.route("**/api/runtime/v1/observation?**", async (route) => {
      const request = runtimeInput(route);
      if (request?.type !== "world.read" || request.worldId !== oldId)
        return route.continue();
      const stale = await route.fetch();
      captured = true;
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      if (late === "success") await route.fulfill({ response: stale });
      else await route.abort("failed");
    });
    await interruptObservation(page, false);
    await expect.poll(() => captured).toBe(true);
    await page.getByRole("button", { name: "My worlds", exact: true }).click();
    await page
      .getByRole("button", { name: `Open world: ${nextTitle}`, exact: true })
      .click();
    const input = page.getByLabel("Your action", { exact: true });
    await input.fill("Keep the new world's draft.");
    const deliveryFilter = (request: Request) =>
      isPlayRead(request) &&
      new URL(request.url()).searchParams.get("id") === oldId;
    const delivered =
      late === "success"
        ? page.waitForEvent("requestfinished", { predicate: deliveryFilter })
        : page.waitForEvent("requestfailed", { predicate: deliveryFilter });
    release();
    await delivered;
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    await expect(
      page.getByRole("heading", { name: nextTitle, exact: true }),
    ).toBeVisible();
    await expect(input).toHaveValue("Keep the new world's draft.");
    await expect(
      page.getByText("Temporarily unable to sync", { exact: true }),
    ).toHaveCount(0);
  });

test("a recovery read cancels a newer same-chain invocation while SSE remains unavailable", async ({
  page,
}) => {
  const worldId = await prepareWorld(page, "Authoritative play cancellation");
  hold = true;
  const first = runtime(page, {
    type: "play.chain.start",
    worldId,
    chainId: "shared-running-context",
    exchangeId: "first-invocation",
    playerText: "Wait beside the door.",
  });
  await expect.poll(() => heldResponse !== null).toBe(true);
  await expect(
    page.getByRole("button", { name: "Cancel generation", exact: true }),
  ).toBeVisible();
  await interruptObservation(page, true);
  await expect(
    page.getByRole("button", { name: "Reload", exact: true }),
  ).toBeVisible();
  finish(heldResponse!);
  heldResponse = null;
  await first;
  const next = runtime(page, {
    type: "play.chain.append",
    worldId,
    chainId: "shared-running-context",
    exchangeId: "peer-invocation",
    playerText: "A newer action from another page.",
  });
  await expect.poll(() => heldResponse !== null).toBe(true);
  await page.route("**/api/runtime/v1/events?**", (route) =>
    route.abort("failed"),
  );
  let cancelledExchange = "";
  await page.route("**/api/runtime/v1", async (route) => {
    const input = runtimeInput(route);
    if (input?.type === "play.chain.cancel") {
      cancelledExchange = input.exchangeId;
      const response = await route.fetch();
      expect(
        ((await response.json()) as { result: { outcome: string } }).result
          .outcome,
      ).toBe("cancellation_requested");
      return route.fulfill({ response });
    }
    return route.continue();
  });
  await page.getByRole("button", { name: "Reload", exact: true }).click();
  await expect(
    page.getByText("A newer action from another page.", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Cancel generation", exact: true })
    .click();
  await next;
  expect(cancelledExchange).toBe("peer-invocation");
  expect(providerCalls).toBe(2);
  heldResponse = null;
});

for (const background of [false, true])
  test(`HTTP 200 body interruption recovers once and manual reload clears persistent failures (${background ? "background" : "initial"})`, async ({
    page,
  }) => {
    await prepareWorld(page, `Interrupted 200 ${background}`);
    await page.addInitScript(() => {
      const nativeFetch = window.fetch.bind(window);
      const control = {
        mode: "interrupted" as "interrupted" | "html" | "healthy",
        reads: 0,
        failures: 1,
        writes: 0,
      };
      Object.assign(window, { rpcFault: control });
      window.fetch = async (input, init) => {
        const request =
          typeof init?.body === "string"
            ? (JSON.parse(init.body) as { request?: { type: string } }).request
            : undefined;
        if (
          request?.type === "play.chain.start" ||
          request?.type === "play.chain.append"
        )
          control.writes++;
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
        if (
          !url.includes("/api/runtime/v1/observation?") ||
          !url.includes("kind=play")
        )
          return nativeFetch(input, init);
        control.reads++;
        if (control.failures-- <= 0 || control.mode === "healthy")
          return nativeFetch(input, init);
        if (control.mode === "html")
          return new Response("<html>unavailable</html>", { status: 200 });
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('{"protocol":'));
              controller.error(
                new TypeError("Controlled response body interruption"),
              );
            },
          }),
          {
            status: 200,
            headers: { "x-narraeon-request-id": "controlled-487" },
          },
        );
      };
    });
    await page.reload();
    const input = page.getByLabel("Your action", { exact: true });
    await expect(input).toBeVisible();
    const state = () =>
      page.evaluate(
        () =>
          (
            window as unknown as {
              rpcFault: {
                mode: string;
                reads: number;
                failures: number;
                writes: number;
              };
            }
          ).rpcFault,
      );
    await expect
      .poll(async () => (await state()).reads)
      .toBeGreaterThanOrEqual(1);
    const notice = page.getByText("Temporarily unable to sync", {
      exact: true,
    });
    await expect(notice).toHaveCount(0);
    await input.fill("Keep the action draft.");
    if (background) {
      await page.evaluate(() => {
        const fault = (window as unknown as { rpcFault: { failures: number } })
          .rpcFault;
        fault.failures = 100;
      });
      await interruptObservation(page, true);
      await expect(notice).toBeVisible();
      await expect(
        page.getByText("Alex waits beside the closed door.", { exact: true }),
      ).toBeVisible();
      await expect(input).toHaveValue("Keep the action draft.");
    } else {
      await page.evaluate(() => {
        const fault = (
          window as unknown as { rpcFault: { failures: number; mode: string } }
        ).rpcFault;
        fault.failures = 100;
        fault.mode = "html";
      });
      await interruptObservation(page, true);
      await expect(notice).toBeVisible();
    }
    await page.evaluate(() => {
      (window as unknown as { rpcFault: { mode: string } }).rpcFault.mode =
        "healthy";
    });
    await page.getByRole("button", { name: "Reload", exact: true }).click();
    await expect(notice).toHaveCount(0);
    await expect(input).toHaveValue("Keep the action draft.");
    expect((await state()).writes).toBe(0);
  });

for (const fault of [
  { label: "HTTP 503", status: 503, terminal: true },
  {
    label: "HTTP 200 synchronizing with stopped SSE",
    status: 200,
    terminal: true,
  },
  {
    label: "HTTP 200 synchronizing with silent SSE",
    status: 200,
    terminal: false,
  },
] as const) {
  test(`a confirmed play write cannot send from stale context during ${fault.label}`, async ({
    page,
  }) => {
    await prepareWorld(page, `Confirmed write ${fault.label}`);
    if (fault.terminal) {
      await interruptObservation(page, true);
    } else {
      await expect
        .poll(() =>
          page.evaluate(() =>
            (
              window as unknown as { isPlayObservationReady(): boolean }
            ).isPlayObservationReady(),
          ),
        )
        .toBe(true);
      await page.evaluate(() =>
        (
          window as unknown as { silencePlayObservation(): void }
        ).silencePlayObservation(),
      );
    }
    let offline = false;
    let failedReads = 0;
    let startCalls = 0;
    let appendCalls = 0;
    await page.route("**/api/runtime/v1/observation?**", async (route) => {
      if (offline && isPlayRead(route.request())) {
        failedReads++;
        if (fault.status === 503) {
          await route.fulfill({ status: 503, body: "Fixture offline" });
        } else {
          await route.fulfill({
            status: 200,
            json: {
              protocol: "narraeon.runtime/v1",
              result: {
                kind: "play",
                value: null,
                workspace: null,
                synchronizing: true,
              },
            },
          });
        }
      } else await route.continue();
    });
    await page.route("**/api/runtime/v1", async (route) => {
      const command = runtimeInput(route);
      if (command?.type === "play.chain.append") appendCalls++;
      if (command?.type !== "play.chain.start") return route.continue();
      startCalls++;
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      offline = true;
      await route.fulfill({ response });
    });
    const input = page.getByLabel("Your action", { exact: true });
    const start = page.getByRole("button", {
      name: "Send action from a fresh context",
      exact: true,
    });
    await input.fill("Open the door.");
    await start.click();
    await expect(input).toHaveValue("");
    await expect.poll(() => failedReads).toBeGreaterThan(0);
    const notice = page.getByText("Temporarily unable to sync", {
      exact: true,
    });
    const syncing = page.getByText("Synchronizing world…", { exact: true });
    if (fault.status === 200) await expect(syncing).toBeVisible();
    if (fault.terminal) await expect(notice).toBeVisible();
    else await expect(notice).toHaveCount(0);
    await expect(
      page.getByText("Alex waits beside the closed door.", { exact: true }),
    ).toBeVisible();

    await input.fill("I speak again.");
    await expect(start).toBeDisabled();
    await start.click({ force: true });
    await input.press("Enter");
    await expect(input).toHaveValue("I speak again.");
    expect(startCalls).toBe(1);
    expect(appendCalls).toBe(0);
    expect(providerCalls).toBe(1);

    offline = false;
    await page.getByRole("button", { name: "Reload", exact: true }).click();
    await expect(notice).toHaveCount(0);
    await expect(syncing).toHaveCount(0);
    await expect(
      page.getByText("The committed reply is visible.", { exact: true }),
    ).toBeVisible();
    await expect(input).toHaveValue("I speak again.");
    const append = page.getByRole("button", {
      name: "Append action",
      exact: true,
    });
    await expect(append).toBeEnabled();
    await append.click();
    await expect(input).toHaveValue("");
    expect(startCalls).toBe(1);
    expect(appendCalls).toBe(1);
    expect(providerCalls).toBe(2);
  });
}

test("initial synchronizing read with stopped SSE offers read-only recovery", async ({
  page,
}) => {
  const title = "Recover initial play snapshot";
  await prepareWorld(page, title, false);
  let unavailable = true;
  let stopped = 0;
  let reads = 0;
  let writes = 0;
  await page.route("**/api/runtime/v1/events?**", async (route) => {
    if (
      unavailable &&
      new URL(route.request().url()).searchParams.get("kind") === "play"
    ) {
      stopped++;
      await route.fulfill({ status: 403, body: "Fixture SSE stopped" });
    } else await route.continue();
  });
  await page.route("**/api/runtime/v1/observation?**", async (route) => {
    if (unavailable && isPlayRead(route.request())) {
      reads++;
      await route.fulfill({
        status: 200,
        json: {
          protocol: "narraeon.runtime/v1",
          result: {
            kind: "play",
            value: null,
            workspace: null,
            synchronizing: true,
          },
        },
      });
    } else await route.continue();
  });
  await page.route("**/api/runtime/v1", async (route) => {
    const command = runtimeInput(route);
    if (
      command?.type === "play.chain.start" ||
      command?.type === "play.chain.append"
    )
      writes++;
    await route.continue();
  });
  await page
    .getByRole("button", { name: `Open world: ${title}`, exact: true })
    .click();
  await expect.poll(() => stopped).toBeGreaterThan(0);
  await expect.poll(() => reads).toBeGreaterThan(0);
  await expect(page.getByText("Opening world…", { exact: true })).toBeVisible();
  const notice = page.getByText("Temporarily unable to sync", { exact: true });
  await expect(notice).toBeVisible();

  unavailable = false;
  const reload = page.getByRole("button", { name: "Reload", exact: true });
  await expect(reload).toHaveCount(1);
  await reload.click();
  await expect(notice).toHaveCount(0);
  await expect(
    page.getByText("Alex waits beside the closed door.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Your action", { exact: true })).toBeVisible();
  expect(writes).toBe(0);
  expect(providerCalls).toBe(0);
});

function isPlayRead(request: Request): boolean {
  const url = new URL(request.url());
  return (
    url.pathname === "/api/runtime/v1/observation" &&
    url.searchParams.get("kind") === "play"
  );
}

function runtimeInput(route: Route): V1Request | undefined {
  if (isPlayRead(route.request()))
    return {
      type: "world.read",
      worldId: new URL(route.request().url()).searchParams.get("id") ?? "",
    };
  return (route.request().postDataJSON() as { request?: V1Request } | null)
    ?.request;
}

async function interruptObservation(
  page: Page,
  terminal: boolean,
): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(() =>
        (
          window as unknown as { isPlayObservationReady(): boolean }
        ).isPlayObservationReady(),
      ),
    )
    .toBe(true);
  await page.evaluate((closed) => {
    (
      window as unknown as { interruptPlayObservation(terminal: boolean): void }
    ).interruptPlayObservation(closed);
  }, terminal);
}

function watchWorldReads(page: Page) {
  const reads = { count: 0 };
  page.on("request", (request) => {
    if (isPlayRead(request)) reads.count++;
  });
  return reads;
}

async function runtime<T = unknown>(
  page: Page,
  request: V1Request,
): Promise<T> {
  const response = await page.request.post("/api/runtime/v1", {
    data: { protocol: "narraeon.runtime/v1", request },
  });
  const body = (await response.json()) as { result: T; error?: unknown };
  expect(response.ok(), JSON.stringify(body.error)).toBe(true);
  return body.result;
}

async function prepareWorld(
  page: Page,
  title: string,
  open = true,
): Promise<string> {
  await page.goto("/");
  await page.locator(".workspace-locale-picker select").selectOption("en");
  await runtime(page, {
    type: "model.save",
    connection: {
      name: "Play sync fixture",
      presetId: "custom",
      provider: "chat_completions",
      baseUrl: providerUrl,
      apiKey: "fixture-secret",
      modelId: "sync-model",
      contextWindowTokens: 64000,
      maxOutputTokens: 8192,
    },
  });
  const package_ = await runtime<{ localId: string; treeRevision: string }>(
    page,
    { type: "content.create" },
  );
  await runtime(page, {
    type: "content.rename",
    packageId: package_.localId,
    name: title,
  });
  const current = await runtime<{ treeRevision: string }>(page, {
    type: "content.read",
    packageId: package_.localId,
  });
  await runtime(page, {
    type: "content.replace",
    packageId: package_.localId,
    baseTreeRevision: current.treeRevision,
    files: [
      { path: "opening.md", contents: "Alex waits beside the closed door.\n" },
      {
        path: "world/current-situation.yaml",
        contents:
          "$document:\n  id: situation.current\n  ref: current-situation\n  title: Current Situation\n  summary: The door.\n  aliases: []\nSituation: Alex waits.\n",
      },
      {
        path: "control/frame.yaml",
        contents:
          "format: narraeon.world-frame/v1\nbindings:\n  currentSituation: situation.current\ninstructions:\n  - markdown: blocks/world.md\ncontext:\n  - slot: { kind: current_situation }\n  - slot: { kind: history, recent: 4 }\n  - slot: { kind: additional_materials }\n",
      },
      { path: "control/blocks/world.md", contents: "Keep facts consistent.\n" },
      {
        path: "control/player-views.yaml",
        contents: "format: narraeon.player-views/v1\nviews: []\n",
      },
    ],
  });
  const created = await runtime<{ world: { worldId: string } }>(page, {
    type: "world.create",
    operationId: `create-${title.toLowerCase().replaceAll(" ", "-")}`,
    packageId: package_.localId,
    model: {
      provider: "chat_completions",
      modelId: "sync-model",
      contextWindowTokens: 64000,
      maxOutputTokens: 8192,
    },
  });
  await page.reload();
  if (open)
    await page
      .getByRole("button", { name: `Open world: ${title}`, exact: true })
      .click();
  return created.world.worldId;
}
