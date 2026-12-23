import type { Socket } from "node:net";
import type { FastifyInstance } from "fastify";

export function closeConnectionsAfterDrain(server: FastifyInstance): void {
  let closing = false;
  const unstarted = new Set<Socket>();
  const closeUnused = (socket: Socket): void => {
    // Node 24 may omit never-used preconnections from its idle HTTP list.
    // Do not interrupt a partially received or active HTTP request.
    if (socket.bytesRead === 0 && socket.bytesWritten === 0) socket.destroy();
  };
  server.server.on("connection", (socket) => {
    unstarted.add(socket);
    socket.once("close", () => unstarted.delete(socket));
    if (closing) closeUnused(socket);
  });
  server.addHook("preClose", () => {
    closing = true;
    for (const socket of unstarted) closeUnused(socket);
    return Promise.resolve();
  });

  const connections = new WeakMap<Socket, { inFlight: number }>();
  server.server.prependListener("request", (request, response) => {
    const socket = request.socket;
    unstarted.delete(socket);
    const connection = connections.get(socket) ?? { inFlight: 0 };
    connections.set(socket, connection);
    connection.inFlight++;
    const complete = (): void => {
      connection.inFlight--;
      // A socket can have multiple pipelined requests with buffered replies.
      if (closing && connection.inFlight === 0) socket.destroySoon();
    };
    response.once("finish", () => {
      if (request.complete) complete();
      else request.once("end", complete);
    });
  });
}
