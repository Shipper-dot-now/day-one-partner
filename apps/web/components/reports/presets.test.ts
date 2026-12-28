import { describe, expect, it } from "vitest";
import { withFrom, withTo } from "./presets";

const filters = {
  from: "2026-11-01",
  to: "2026-11-30",
  by: "affiliate" as const,
};

describe("report dates", () => {
  it("moves the last day up when the first day passes it", () => {
    expect(withFrom(filters, "2026-12-28")).toMatchObject({
      from: "2026-12-28",
      to: "2026-12-28",
    });
    expect(withFrom(filters, "2026-11-10")).toMatchObject({
      from: "2026-11-10",
      to: "2026-11-30",
    });
  });

  it("moves the first day back when the last day goes before it", () => {
    expect(withTo(filters, "2026-10-15")).toMatchObject({
      from: "2026-10-15",
      to: "2026-10-15",
    });
    expect(withTo(filters, "2026-11-20")).toMatchObject({
      from: "2026-11-01",
      to: "2026-11-20",
    });
  });
});
