import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { connect, createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSecureContext, TLSSocket } from "node:tls";
import { createDatabaseProbe } from "@dop/db";
import { expect, inject, it } from "vitest";

function certificate() {
  const directory = mkdtempSync(join(tmpdir(), "readiness-tls-"));
  try {
    const key = join(directory, "key.pem");
    const cert = join(directory, "cert.pem");
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-keyout",
        key,
        "-out",
        cert,
        "-days",
        "1",
        "-subj",
        "/CN=localhost",
      ],
      { stdio: "ignore" },
    );
    return createSecureContext({
      key: readFileSync(key),
      cert: readFileSync(cert),
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** TLS terminator accepts Postgres SSLRequest, then forwards decoded traffic. */
async function tlsProxy() {
  const upstream = new URL(inject("databaseUrl"));
  const upstreamHost = upstream.hostname;
  const upstreamPort = Number(upstream.port || 5432);
  const context = certificate();
  const sockets = new Set<Socket>();
  const servernames: string[] = [];
  let stall = false;
  const server = createServer((raw) => {
    sockets.add(raw);
    raw.on("close", () => sockets.delete(raw));
    raw.on("error", () => {});
    raw.once("data", () => {
      raw.write("S");
      const tls = new TLSSocket(raw, {
        isServer: true,
        secureContext: context,
      });
      tls.on("error", () => {});
      tls.on("secure", () => {
        servernames.push(tls.servername || "");
      });
      if (stall) {
        tls.resume();
        return;
      }
      const remote = connect(upstreamPort, upstreamHost);
      remote.on("error", () => tls.destroy());
      tls.on("close", () => remote.destroy());
      tls.pipe(remote).pipe(tls);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Missing TLS proxy port");
  upstream.hostname = "localhost";
  upstream.port = String(address.port);
  upstream.searchParams.set("sslmode", "require");
  return {
    probe: createDatabaseProbe(upstream.href),
    sockets,
    servernames,
    stall: () => {
      stall = true;
    },
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    },
  };
}

it("preserves PostgreSQL TLS SNI and quietly closes healthy and stalled TLS sockets", async () => {
  const proxy = await tlsProxy();
  try {
    await proxy.probe();
    expect(proxy.servernames).toEqual(["localhost"]);
    await expect.poll(() => proxy.sockets.size).toBe(0);
    proxy.stall();
    await expect(proxy.probe()).rejects.toThrow();
    await expect.poll(() => proxy.sockets.size).toBe(0);
    expect(proxy.servernames).toEqual(["localhost", "localhost"]);
  } finally {
    await proxy.close();
  }
});
