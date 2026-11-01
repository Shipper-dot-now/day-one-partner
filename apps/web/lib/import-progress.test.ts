import { describe, expect, it } from "vitest";
import { lastActivity, percentDone } from "./import-progress";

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
