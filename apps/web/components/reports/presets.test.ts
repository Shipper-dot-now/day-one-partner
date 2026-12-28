import { describe, expect, it } from "vitest";
import { dateProblem } from "./presets";

describe("report dates", () => {
  it("is fine with days in order, one day included", () => {
    expect(dateProblem({ from: "2026-11-01", to: "2026-11-30" })).toBeNull();
    expect(dateProblem({ from: "2026-12-28", to: "2026-12-28" })).toBeNull();
  });

  it("says when the first day is after the last", () => {
    expect(dateProblem({ from: "2026-12-28", to: "2026-11-30" })).toBe(
      "reversed",
    );
  });

  it("waits while a year is still being typed", () => {
    expect(dateProblem({ from: "2026-11-01", to: "0002-11-30" })).toBe(
      "typing",
    );
    expect(dateProblem({ from: "0202-11-01", to: "2026-11-30" })).toBe(
      "typing",
    );
    expect(dateProblem({ from: "2026-11-01", to: "302026-12-11" })).toBe(
      "typing",
    );
  });
});
