import { describe, expect, it } from "vitest";
import {
  ACTIVE_POLL_MS,
  ACTIVE_WINDOW_MS,
  nextPollAt,
  QUIET_POLL_MS,
} from "./poll.ts";

const at = (iso: string) => new Date(iso);

describe("when a restricted-key connection is next fetched", () => {
  it("is a minute away while events are arriving", () => {
    const now = at("2026-11-02T10:07:20Z");
    const next = nextPollAt(now, at("2026-11-02T09:50:00Z"));
    expect(next.getTime() - now.getTime()).toBe(ACTIVE_POLL_MS);
  });

  it("rests until the next quarter hour once quiet for the whole window", () => {
    const quiet = at("2026-11-02T10:07:20Z");
    const lastActive = new Date(quiet.getTime() - ACTIVE_WINDOW_MS);
    expect(nextPollAt(quiet, lastActive).toISOString()).toBe(
      "2026-11-02T10:15:00.000Z",
    );
  });

  it("never comes sooner than a minute, nor later than a quarter hour and a minute", () => {
    const longAgo = at("2026-01-01T00:00:00Z");
    for (let seconds = 0; seconds < 900; seconds += 7) {
      const now = new Date(
        at("2026-11-02T10:00:00Z").getTime() + seconds * 1000,
      );
      const wait = nextPollAt(now, longAgo).getTime() - now.getTime();
      expect(wait).toBeGreaterThanOrEqual(ACTIVE_POLL_MS);
      expect(wait).toBeLessThanOrEqual(QUIET_POLL_MS + ACTIVE_POLL_MS);
    }
  });
});
