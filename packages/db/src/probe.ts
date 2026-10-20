import { connect, type Socket } from "node:net";
import postgres from "postgres";

/** Isolated, disposable connection: a stuck probe cannot block business queries. */
export function createDatabaseProbe(url: string): () => Promise<void> {
  return async () => {
    let socket: Socket | undefined;
    // Documented custom-socket hook is absent from postgres 3.4.9 types.
    const options = {
      socket: (address: { host: string[]; port: number[]; path?: string }) =>
        new Promise<Socket>((resolve, reject) => {
          socket = address.path
            ? connect(address.path)
            : connect(address.port[0] ?? 5432, address.host[0] ?? "localhost");
          Object.assign(socket, {
            host: address.host[0] ?? "localhost",
            port: address.port[0] ?? 5432,
          });
          socket.once("error", reject);
          socket.once("close", () =>
            reject(new Error("Database probe connection closed")),
          );
          socket.once("connect", () => {
            if (socket) resolve(socket);
          });
        }),
      max: 1,
      connect_timeout: 1,
    };
    const client = postgres(url, options);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        client`select 1`,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            reject(new Error("Database probe timed out"));
          }, 1500);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      // Cancel requests even if TCP connected but PostgreSQL never responded.
      if (socket && !socket.closed) {
        const closed = new Promise<void>((resolve) =>
          socket?.once("close", resolve),
        );
        socket.destroy();
        await closed;
      }
      await client.end({ timeout: 0 });
    }
  };
}
