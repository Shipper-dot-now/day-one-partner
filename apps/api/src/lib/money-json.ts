import { z } from "@hono/zod-openapi";

/** Money crosses the API as an integer string of minor units, never a float. */
export const MoneyJson = z
  .object({
    amount: z.string().regex(/^-?\d+$/),
    currency: z.string().regex(/^[A-Z]{3}$/),
  })
  .openapi("Money");
