import { z } from "zod";

const Dated = z.object({ created: z.number().int().optional() });

/** When Stripe recorded an event, from its payload; null if it doesn't say. */
export function eventTime(payload: unknown): Date | null {
  const { created } = Dated.parse(payload);
  return created === undefined ? null : new Date(created * 1000);
}
