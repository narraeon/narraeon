import { randomUUID } from "node:crypto";
import { PassThrough } from "node:stream";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  conversationUpdate,
  type ConversationState,
  type ConversationTarget,
} from "../protocol/conversationObservation.ts";
import { v1Protocol } from "../protocol/v1.ts";
import { ConversationReadPending } from "../runtime/ConversationReadPending.ts";
import type { V1Runtime } from "../runtime/V1Runtime.ts";

/** A connection observes an independently owned Runtime task. No connection
 * teardown path has access to the model's cancellation signal. */
export function registerConversationStream(
  server: FastifyInstance,
  runtime: Pick<V1Runtime, "readConversation" | "subscribeConversation"> &
    Partial<Pick<V1Runtime, "recordConversationFailure">>,
): void {
  const connections = new Set<PassThrough>();
  server.addHook("preClose", () => {
    for (const stream of connections) stream.destroy();
    return Promise.resolve();
  });
  interface Query {
    kind?: string;
    id?: string;
    sessionId?: string;
  }
  // The POST passes through the same existing Host, Origin and Android access
  // hooks as Runtime commands. GET is an observation-only compatibility route:
  // it does not have a validated Origin and must not confer plan access.
  const planAccess = (request: FastifyRequest): boolean =>
    request.method === "POST" && request.headers.origin !== undefined;
  const observe = (
    request: FastifyRequest<{ Querystring: Query }>,
    reply: FastifyReply,
  ) => {
    const target = parseTarget(request.query);
    if (target === null)
      return reply.code(400).send({ error: "Invalid conversation target" });
    const chatGptAccess = planAccess(request);
    const stream = new PassThrough();
    connections.add(stream);
    const epoch = randomUUID();
    let sequence = 0;
    let changes = 0;
    let durableChanged = true;
    let reading = false;
    let previous: ConversationState | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const write = (text: string): void => {
      if (stream.destroyed) return;
      // A slow renderer may reconnect from a snapshot; it cannot backpressure
      // Provider execution or accumulate unbounded queued token events.
      if (stream.readableLength + stream.writableLength > 1024 * 1024) {
        stream.destroy();
        return;
      }
      stream.write(text);
    };
    const read = async (): Promise<void> => {
      if (reading || stream.destroyed) return;
      reading = true;
      const revision = changes;
      const reload = durableChanged;
      durableChanged = false;
      try {
        const next = await runtime.readConversation(
          target,
          reload ? undefined : (previous ?? undefined),
          chatGptAccess,
        );
        if (stream.destroyed) return;
        // Subscribe-before-read plus a revision check closes the initialization
        // and asynchronous snapshot race without replaying transient deltas.
        if (
          previous === null ||
          JSON.stringify(previous) !== JSON.stringify(next)
        ) {
          const update = conversationUpdate(previous, next);
          write(
            `id: ${epoch}:${++sequence}\nevent: observation\ndata: ${JSON.stringify({ protocol: v1Protocol, update })}\n\n`,
          );
          previous = next;
        }
      } catch (error: unknown) {
        if (error instanceof ConversationReadPending) {
          durableChanged = true;
          changes += 1;
          return;
        }
        request.log.error(
          { err: error, conversationTarget: target },
          "conversation observation failed",
        );
        await runtime.recordConversationFailure?.(target, error);
        write(
          `event: failure\ndata: ${JSON.stringify({ message: error instanceof Error ? error.message : "Conversation observation failed" })}\n\n`,
        );
        stream.end();
        cleanup();
      } finally {
        reading = false;
        if (revision !== changes && !stream.writableEnded) schedule();
      }
    };
    const schedule = (): void => {
      if (timer !== undefined || reading || stream.destroyed) return;
      timer = setTimeout(() => {
        timer = undefined;
        void read();
      }, 25);
    };
    const unsubscribe = runtime.subscribeConversation(target, (durable) => {
      changes += 1;
      durableChanged ||= durable;
      schedule();
    });
    const heartbeat = setInterval(
      () => write("event: heartbeat\ndata: {}\n\n"),
      15_000,
    );
    const cleanup = (): void => {
      unsubscribe();
      clearInterval(heartbeat);
      clearTimeout(timer);
      connections.delete(stream);
    };
    stream.on("close", cleanup);
    reply.raw.on("close", () => stream.destroy());
    write(": connected\nretry: 1000\n\n");
    void read();
    return reply
      .header("Cache-Control", "no-store")
      .header("X-Accel-Buffering", "no")
      .type("text/event-stream; charset=utf-8")
      .send(stream);
  };
  server.get<{ Querystring: Query }>("/api/runtime/v1/events", observe);
  server.post<{ Querystring: Query }>("/api/runtime/v1/events", observe);
  server.post<{ Querystring: Query }>(
    "/api/runtime/v1/observation",
    async (request, reply) => {
      const target = parseTarget(request.query);
      if (target === null)
        return reply.code(400).send({ error: "Invalid conversation target" });
      try {
        return reply.send({
          protocol: v1Protocol,
          result: await runtime.readConversation(
            target,
            undefined,
            planAccess(request),
          ),
        });
      } catch (error: unknown) {
        if (error instanceof ConversationReadPending)
          return reply.code(503).send({ error: error.message });
        await runtime.recordConversationFailure?.(target, error);
        throw error;
      }
    },
  );
}

function parseTarget(query: {
  kind?: string;
  id?: string;
  sessionId?: string;
}): ConversationTarget | null {
  const { kind, id, sessionId } = query;
  if (
    (kind !== "play" &&
      kind !== "setting" &&
      kind !== "revision" &&
      kind !== "orchestration") ||
    typeof id !== "string" ||
    !/^[A-Za-z0-9_-]{1,200}$/.test(id) ||
    (sessionId !== undefined &&
      (kind === "play" ||
        typeof sessionId !== "string" ||
        !/^[A-Za-z0-9_-]{1,200}$/.test(sessionId)))
  )
    return null;
  return kind === "play"
    ? { kind, id }
    : { kind, id, ...(sessionId === undefined ? {} : { sessionId }) };
}
