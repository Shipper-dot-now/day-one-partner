import { createServer, type Server } from "node:http";
import { type AddressInfo, createServer as createTcpServer } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { postWebhook } from "./deliver.ts";
import { guardedFetch, type Resolve } from "./node-egress.ts";

// A local endpoint stands in for the company's server, and a fake DNS
// says what each name resolves to.
let server: Server;
let port = 0;
const received: string[] = [];
beforeAll(async () => {
  server = createServer((request, response) => {
    received.push(`${request.method} ${request.headers.host}`);
    request.resume();
    response.writeHead(204).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));

const dns =
  (answers: Record<string, string[]>): Resolve =>
  (hostname) =>
    Promise.resolve(
      (answers[hostname] ?? []).map((address) => ({
        address,
        family: address.includes(":") ? 6 : 4,
      })),
    );

const delivery = { id: "msg_1", payload: { type: "webhook.test" } };
const post = (send: typeof fetch, url: string) =>
  postWebhook(
    send,
    { url, secret: "whsec_dGVzdA==", delivery },
    new AbortController().signal,
  );

describe("sending webhooks on Node", () => {
  it.each([
    ["loopback", ["127.0.0.1"]],
    ["cloud metadata", ["169.254.169.254"]],
    ["a private network", ["10.0.0.5"]],
    ["IPv6 loopback", ["::1"]],
    ["an IPv4-mapped loopback", ["::ffff:127.0.0.1"]],
    ["one private answer among public ones", ["93.184.215.14", "10.0.0.5"]],
  ])(
    "refuses a name resolving to %s, before connecting",
    async (_, answers) => {
      received.length = 0;
      const send = guardedFetch({
        resolve: dns({ "hooks.acme.example": answers }),
      });
      const attempt = await post(send, `http://hooks.acme.example:${port}/`);
      expect(attempt).toMatchObject({ ok: false, status: null, retry: true });
      expect(attempt.ok ? "" : attempt.error).toMatch(
        /private or reserved address/,
      );
      expect(received).toEqual([]);
    },
  );

  it("refuses a private address written out", async () => {
    const attempt = await post(guardedFetch(), `http://127.0.0.1:${port}/`);
    expect(attempt.ok ? "" : attempt.error).toMatch(/private or reserved/);
  });

  it("connects to exactly the address it checked, resolving once", async () => {
    received.length = 0;
    let lookups = 0;
    // A rebinding name: public when checked, private afterwards. Allowing
    // only the first answer shows the connection never asks DNS again.
    const rebinding: Resolve = () => {
      lookups += 1;
      return Promise.resolve([
        { address: lookups === 1 ? "127.0.0.1" : "10.9.9.9", family: 4 },
      ]);
    };
    const send = guardedFetch({
      resolve: rebinding,
      isAllowed: (address) => address === "127.0.0.1",
    });
    const attempt = await post(send, `http://hooks.acme.example:${port}/hook`);
    expect(attempt).toEqual({ ok: true, status: 204 });
    expect(lookups).toBe(1);
    // Sent under its own name, to the checked address.
    expect(received).toEqual([`POST hooks.acme.example:${port}`]);
  });

  it("records an answer outside HTTP's status range as a failure", async () => {
    // Node's parser takes any 3-digit status; a Response can't hold 600.
    const odd = createTcpServer((socket) => {
      socket.once("data", () =>
        socket.end("HTTP/1.1 600 Odd\r\nContent-Length: 0\r\n\r\n"),
      );
    });
    await new Promise<void>((resolve) => odd.listen(0, "127.0.0.1", resolve));
    const oddPort = (odd.address() as AddressInfo).port;
    try {
      const send = guardedFetch({
        resolve: dns({ "hooks.acme.example": ["127.0.0.1"] }),
        isAllowed: () => true,
      });
      const attempt = await post(send, `http://hooks.acme.example:${oddPort}/`);
      expect(attempt).toMatchObject({ ok: false, status: null, retry: true });
      expect(attempt.ok ? "" : attempt.error).toMatch(/answered 600/);
    } finally {
      await new Promise((resolve) => odd.close(resolve));
    }
  });
});
