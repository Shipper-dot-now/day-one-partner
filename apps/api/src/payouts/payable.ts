import type { Payable } from "@dop/db";
import type { z } from "@hono/zod-openapi";
import type { PayableJson } from "./json.ts";

export function payableToJson(payable: Payable): z.infer<typeof PayableJson> {
  const {
    balance,
    affiliate,
    program,
    inPayout,
    profile,
    belowMinimum,
    sharesAccountWith,
    managed,
  } = payable;
  return {
    affiliate: {
      id: affiliate.id,
      name: affiliate.name,
      email: affiliate.email,
    },
    program,
    due: { amount: balance.due.toString(), currency: balance.currency },
    inPayout:
      inPayout === null
        ? null
        : { amount: inPayout.toString(), currency: balance.currency },
    profile: profile
      ? {
          method: profile.method,
          email: profile.email,
          accountName: profile.accountName,
        }
      : null,
    belowMinimum:
      belowMinimum === null
        ? null
        : { amount: belowMinimum.toString(), currency: balance.currency },
    sharesAccountWith,
    managed,
  };
}
