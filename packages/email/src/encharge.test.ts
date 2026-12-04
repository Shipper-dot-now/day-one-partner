import { expect, it, vi } from "vitest";
import { createEnchargeTransport } from "./encharge.ts";
import { renderEmail } from "./render.ts";

const apiKey = "private-encharge-key";
const from = { email: "accounts@example.test", name: "Day One Partner" };
const email = renderEmail({
  to: "ada@example.test",
  expiresAt: "2026-10-18T15:00:00.000Z",
  template: {
    kind: "verification",
    name: "Ada",
    actionUrl: "https://example.test/verify?token=private-link-token",
  },
});

it("sends Encharge's HTML contract without URL tracking or unsubscribe checks", async () => {
  const fetchFn = vi.fn<typeof fetch>(() =>
    Promise.resolve(new Response(null, { status: 202 })),
  );
  await createEnchargeTransport({ apiKey, from, fetchFn }).send(email);
  const [url, init] = fetchFn.mock.calls[0] ?? [];
  expect(url).toBe("https://api.encharge.io/v1/emails/send");
  expect(init?.method).toBe("POST");
  expect(init?.headers).toEqual({
    "X-Encharge-Token": apiKey,
    "Content-Type": "application/json",
  });
  expect(init?.redirect).toBe("manual");
  expect(init?.signal).toBeInstanceOf(AbortSignal);
  expect(JSON.parse(String(init?.body))).toEqual({
    to: email.to,
    from,
    subject: email.subject,
    html: email.html,
    UTMTags: false,
    unsubscribeCheck: false,
  });
});

it.each([400, 401, 429, 500, 503])(
  "sanitizes HTTP %s errors and never reads provider bodies",
  async (status) => {
    const response = new Response(`${apiKey} ${email.html}`, { status });
    const readBody = vi.spyOn(response, "text");
    const transport = createEnchargeTransport({
      apiKey,
      from,
      fetchFn: () => Promise.resolve(response),
    });
    await expect(transport.send(email)).rejects.toThrow(
      `Encharge rejected email (HTTP ${status})`,
    );
    expect(readBody).not.toHaveBeenCalled();
  },
);

it("sanitizes network exceptions including credentials and auth links", async () => {
  const transport = createEnchargeTransport({
    apiKey,
    from,
    fetchFn: () => Promise.reject(new Error(`${apiKey} ${email.text}`)),
  });
  await expect(transport.send(email)).rejects.toThrow(
    /^Encharge request failed or timed out$/,
  );
});

it("aborts a stalled provider request with a safe timeout error", async () => {
  const fetchFn: typeof fetch = (_url, init) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener(
        "abort",
        () => reject(init.signal?.reason),
        { once: true },
      );
    });
  await expect(
    createEnchargeTransport({ apiKey, from, fetchFn, timeoutMs: 20 }).send(
      email,
    ),
  ).rejects.toThrow(/^Encharge request failed or timed out$/);
});

it("sends a company's email under its name, from our address", async () => {
  const fetchFn = vi.fn<typeof fetch>(() =>
    Promise.resolve(new Response(null, { status: 202 })),
  );
  await createEnchargeTransport({ apiKey, from, fetchFn }).send({
    ...email,
    fromName: "Acme",
  });
  const [, init] = fetchFn.mock.calls[0] ?? [];
  expect(JSON.parse(String(init?.body)).from).toEqual({
    email: from.email,
    name: "Acme",
  });
});
