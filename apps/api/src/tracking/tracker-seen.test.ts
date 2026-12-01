import { describe, expect, it } from "vitest";
import { browser } from "./fake-browser.ts";

const HOUR = 60 * 60 * 1000;
const THREE_DAYS = 72 * HOUR;

/** A page whose reports to us are answered with `body`. */
function page(body: object) {
  const requests: string[] = [];
  const fetch = (url: string) => {
    requests.push(url);
    return Promise.resolve(Response.json(body));
  };
  return browser("https://example.com/", { dataKey: "ws_123", fetch });
}

/** How long until the script reports again, from what it stored. */
const dueIn = (storage: Map<string, string>) =>
  Number(storage.get("dop_seen")) + 12 * HOUR - Date.now();

describe("the tracker's report that it's live", () => {
  it("stays quiet for days once we say the host is on file", async () => {
    const first = page({ backoffMs: THREE_DAYS });
    await first.settle();
    expect(dueIn(first.storage)).toBeGreaterThan(THREE_DAYS - 60_000);
    expect(dueIn(first.storage)).toBeLessThanOrEqual(THREE_DAYS);
  });

  it("never waits longer than 30 days, whatever we say", async () => {
    const first = page({ backoffMs: 365 * 24 * HOUR });
    await first.settle();
    expect(dueIn(first.storage)).toBeLessThanOrEqual(30 * 24 * HOUR);
  });

  it("keeps its 12 hours when the answer has no usable backoff", async () => {
    for (const body of [{}, { backoffMs: "soon" }, { backoffMs: -5 }]) {
      const first = page(body);
      await first.settle();
      expect(dueIn(first.storage)).toBeLessThanOrEqual(12 * HOUR);
      expect(dueIn(first.storage)).toBeGreaterThan(11 * HOUR);
    }
  });
});
