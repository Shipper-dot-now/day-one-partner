import { describe, expect, it } from "vitest";
import { lastActivity, percentDone, readingLine } from "./import-progress";

describe("lastActivity", () => {
  it("says how long ago an import moved", () => {
    expect(lastActivity(3)).toBe("just now");
    expect(lastActivity(42)).toBe("42 seconds ago");
    expect(lastActivity(65)).toBe("1 minute ago");
    expect(lastActivity(150)).toBe("2 minutes ago");
  });
});

describe("percentDone", () => {
  it("rounds down and only says 100 once everything is done", () => {
    expect(percentDone({ done: 0, total: 0 })).toBe(0);
    expect(percentDone({ done: 1, total: 3 })).toBe(33);
    expect(percentDone({ done: 999, total: 1000 })).toBe(99);
    expect(percentDone({ done: 1000, total: 1000 })).toBe(100);
  });
});

describe("readingLine", () => {
  it("names the list, with its page or the lookups left", () => {
    expect(readingLine({ resource: "referrals", page: 1, left: 1 })).toBe(
      "Reading referrals",
    );
    expect(readingLine({ resource: "referrals", page: 7, left: 1 })).toBe(
      "Reading referrals · page 7",
    );
    expect(readingLine({ resource: "links", page: 1, left: 660 })).toBe(
      "Reading affiliates' links · 660 left",
    );
    expect(readingLine({ resource: "partners", page: null, left: 1 })).toBe(
      "Reading affiliates",
    );
  });
});
