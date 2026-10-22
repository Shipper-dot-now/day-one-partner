import { expect, it } from "vitest";
import { ImportBalance } from "./json.ts";

it.each([
  "12.50",
  "not-a-number",
  "",
  "0",
  "-10",
  "1e3",
  "9223372036854775808",
])(
  "rejects malformed or out-of-range balance %j without throwing",
  (amount) => {
    const result = ImportBalance.safeParse({
      id: "b1",
      promoterId: "a1",
      amount,
      currency: "USD",
    });
    expect(result.success).toBe(false);
  },
);
it.each(["1", "9007199254740993", "9223372036854775807"])(
  "preserves exact valid minor units %s",
  (amount) => {
    expect(
      ImportBalance.parse({
        id: "b1",
        promoterId: "a1",
        amount,
        currency: "USD",
      }).amount,
    ).toBe(amount);
  },
);
