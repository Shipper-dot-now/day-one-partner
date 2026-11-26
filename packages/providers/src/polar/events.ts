import { z } from "zod";

const Identified = z.object({
  id: z.string(),
  status: z.string().optional(),
});

/**
 * The id we store a Polar event under: what it's about, not the delivery.
 * A payment is paid once, and a refund or dispute changes status a few
 * times, so the same change reaching us by webhook and by catch-up (or
 * redelivered) is stored once. Null when the data names nothing.
 */
export function polarEventId(type: string, data: unknown): string | null {
  const parsed = Identified.safeParse(data);
  if (!parsed.success) return null;
  const { id, status } = parsed.data;
  if (type === "order.paid") return `order.paid:${id}`;
  if (type.startsWith("refund.")) return `refund:${id}:${status ?? ""}`;
  if (type.startsWith("dispute.")) return `dispute:${id}:${status ?? ""}`;
  return `${type}:${id}`;
}
