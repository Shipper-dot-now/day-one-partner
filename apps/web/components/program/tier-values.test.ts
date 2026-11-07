import { describe, expect, it } from "vitest";
import { describeTiers, tierProgress } from "@/lib/commission";
import {
  emptyProgram,
  programFormSchema,
  programFormValues,
  programRequest,
} from "./program-form-values";
import { nextTier } from "./tier-values";

const program = {
  ...emptyProgram,
  name: "Partners",
  slug: "partners",
  websiteUrl: "https://example.com",
};
const tierRows = [
  { customers: "5", percent: "25" },
  { customers: "20", percent: "30.5" },
];
const issuePaths = (values: typeof program) =>
  programFormSchema
    .safeParse(values)
    .error?.issues.map((issue) => issue.path.join("."));

describe("performance tiers in the program form", () => {
  it("round-trips tiers through the API's shape", () => {
    const request = programRequest({ ...program, tiers: tierRows });
    expect(request.commissionTiers).toEqual([
      { customers: 5, basisPoints: 2_500 },
      { customers: 20, basisPoints: 3_050 },
    ]);
    const edited = programFormValues({
      ...request,
      id: crypto.randomUUID(),
      signupUrl: "https://example.com/join/partners",
      createdAt: new Date().toISOString(),
    });
    expect(edited.tiers).toEqual(tierRows);
    expect(programFormSchema.safeParse(edited).success).toBe(true);
  });

  it("sends no tiers when there are no rows or the reward is fixed", () => {
    expect(programRequest(program).commissionTiers).toBeNull();
    const flat = {
      ...program,
      rewardType: "flat",
      flatAmount: "50",
      tiers: tierRows,
    } as const;
    expect(programRequest(flat).commissionTiers).toBeNull();
    // Hidden rows for a fixed amount aren't checked either.
    expect(
      programFormSchema.safeParse({
        ...flat,
        tiers: [{ customers: "x", percent: "" }],
      }).success,
    ).toBe(true);
  });

  it("flags bad and out-of-order rows beside the field", () => {
    expect(
      issuePaths({
        ...program,
        tiers: [
          { customers: "10", percent: "25" },
          { customers: "10", percent: "101" },
          { customers: "0", percent: "30" },
        ],
      }),
    ).toEqual(["tiers.1.customers", "tiers.1.percent", "tiers.2.customers"]);
  });

  it("suggests a next row above the last", () => {
    expect(nextTier([])).toEqual({ customers: "10", percent: "25" });
    expect(nextTier(tierRows)).toEqual({ customers: "25", percent: "35.5" });
  });
});

describe("describing tiers", () => {
  const tiers = [
    { customers: 5, basisPoints: 2_500 },
    { customers: 20, basisPoints: 3_000 },
  ];

  it("lists each step", () => {
    expect(describeTiers(tiers)).toBe(
      "Performance tiers: 25% from 5 paying customers, 30% from 20",
    );
  });

  it("says where the affiliate stands", () => {
    expect(tierProgress(tiers, 1)).toBe(
      "You have 1 paying customer; 4 more to reach 25%",
    );
    expect(tierProgress(tiers, 6)).toBe(
      "You have 6 paying customers, so your rate is 25%; 14 more to reach 30%",
    );
    expect(tierProgress(tiers, 25)).toBe(
      "You have 25 paying customers, so your rate is 30%",
    );
  });
});
