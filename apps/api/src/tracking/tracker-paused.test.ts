import { expect, it, vi } from "vitest";
import { browser } from "./fake-browser.ts";

const hour = 3600000;
it.each([3, 23, 24, 27])(
  "uses the original pause window when a prior click expires %i hours after the visit",
  async (hours) => {
    const at = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(at);
    try {
      const current = crypto.randomUUID();
      const storage = new Map([
        ["dop_ref", JSON.stringify({ value: current, expiresAt: at + hour })],
      ]);
      const options = {
        storage,
        dataKey: "ws_test",
        fetch: async () =>
          Response.json({ retry: true, clickId: null, expiresAt: null }),
      };
      const landing = browser("https://acme.example/?via=bea", options);
      await landing.settle();
      expect(landing.tracker.referral()).toBe(current);

      clock.mockReturnValue(at + hours * hour);
      const checkout = browser("https://acme.example/checkout", {
        ...options,
        jar: landing.jar,
        links: ["https://buy.polar.sh/polar_cl_example"],
        paddleButtons: [null],
      });
      const expected = hours < 24 ? "bea" : null;
      const ready = () =>
        new Promise((resolve) => checkout.tracker.ready(resolve));
      expect(await ready()).toBe(expected);
      expect(await ready()).toBe(expected);
      const link = new URL(checkout.anchors[0]?.href ?? "");
      expect(link.searchParams.get("reference_id")).toBe(expected);
      const paddle =
        checkout.paddleButtons[0]?.getAttribute("data-custom-data");
      expect(JSON.parse(paddle ?? "{}").dop_referral ?? null).toBe(expected);
      if (expected)
        expect(JSON.parse(storage.get("dop_ref") ?? "{}")).toEqual({
          value: expected,
          expiresAt: at + 24 * hour,
          visitedAt: at,
        });
    } finally {
      clock.mockRestore();
    }
  },
);
