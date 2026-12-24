import { z } from "zod";

export function captureTime(payload: unknown): Date {
  const at = eventTime(payload);
  if (!at) throw new Error("Missing capture event time");
  return at;
}

const Dated = z.object({ created: z.number().int().optional() });

/** When Stripe recorded an event, from its payload; null if it doesn't say. */
export function eventTime(payload: unknown): Date | null {
  const { created } = Dated.parse(payload);
  return created === undefined ? null : new Date(created * 1000);
}
