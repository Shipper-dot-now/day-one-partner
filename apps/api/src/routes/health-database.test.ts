import { connect, createServer, type Socket } from "node:net";
import { createDatabaseProbe } from "@dop/db";
import { createLogger } from "@dop/logger";
import { expect, inject, it } from "vitest";
import { healthRoutes } from "./health.ts";

/** Starts as a TCP black hole, then forwards new connections to real Postgres. */
async function databaseProxy() {
  const upstream = new URL(inject("databaseUrl"));
  const host = upstream.hostname;
  const port = Number(upstream.port || 5432);
  const sockets = new Set<Socket>();
  let forward = false;
  let accepted = 0;
  const server = createServer((socket) => {
    accepted += 1;
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    if (forward) {
      const remote = connect(port, host);
      remote.on("error", () => socket.destroy());
      socket.on("close", () => remote.destroy());
      socket.pipe(remote).pipe(socket);
    } else socket.resume();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Missing proxy port");
  upstream.hostname = "127.0.0.1";
  upstream.port = String(address.port);
  return {
    url: upstream.href,
    sockets,
    accepted: () => accepted,
    recover: () => {
      forward = true;
    },
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    },
  };
}

it("closes hung database sockets and recovers without restarting the API", async () => {
  const proxy = await databaseProxy();
  const routes = healthRoutes({
    checkDatabase: createDatabaseProbe(proxy.url),
    logger: createLogger("test", "silent"),
  });
  try {
    const pending = Promise.all([
      routes.request("/health/ready"),
      routes.request("/health/ready"),
      routes.request("/health/ready"),
    ]);
    expect((await routes.request("/health")).status).toBe(200);
    expect((await pending).map((response) => response.status)).toEqual([
      503, 503, 503,
    ]);
    await expect.poll(() => proxy.sockets.size).toBe(0);
    expect(proxy.accepted()).toBe(1);
    expect((await routes.request("/health/ready")).status).toBe(503);
    await expect.poll(() => proxy.sockets.size).toBe(0);
    expect(proxy.accepted()).toBe(2);
    proxy.recover();
    expect((await routes.request("/health/ready")).status).toBe(200);
    await expect.poll(() => proxy.sockets.size).toBe(0);
    expect(proxy.accepted()).toBe(3);
  } finally {
    await proxy.close();
  }
});
