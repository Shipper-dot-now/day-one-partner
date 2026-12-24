import { expect, it } from "vitest";
import { historyTitle, statusLabels } from "./labels";

it("describes a replaced award without calling it a customer refund", () => {
  expect(statusLabels.reversed).toBe("Reversed");
  expect(historyTitle("superseded", false)).toBe(
    "Replaced by an earlier payment",
  );
});

it("distinguishes automatic rate corrections from a person's adjustment", () => {
  expect(historyTitle("adjustment", false)).toBe("Commission rate corrected");
  expect(historyTitle("adjustment", true)).toBe("Adjusted by hand");
});
