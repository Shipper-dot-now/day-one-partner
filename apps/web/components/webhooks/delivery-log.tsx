"use client";

import { FormError } from "@/components/form/form-parts";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useWebhookDeliveries, type WebhookDelivery } from "./queries";

const timeFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

const statusVariant = {
  delivered: "secondary",
  pending: "outline",
  failed: "destructive",
} as const;

/** What happened to a delivery, in a few words. */
function detailOf(delivery: WebhookDelivery): string {
  const code = delivery.lastStatusCode ? `HTTP ${delivery.lastStatusCode}` : "";
  if (delivery.status === "delivered") return code;
  if (delivery.attempts === 0) return "Waiting to be sent";
  const parts = [
    code,
    delivery.lastError,
    delivery.nextAttemptAt
      ? `next try ${timeFormat.format(new Date(delivery.nextAttemptAt))}`
      : null,
  ];
  return parts.filter(Boolean).join(" · ");
}

function DeliveryRow({ delivery }: { delivery: WebhookDelivery }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
      <Badge variant={statusVariant[delivery.status]}>{delivery.status}</Badge>
      <code>{delivery.eventType}</code>
      <span className="text-muted-foreground">
        {timeFormat.format(new Date(delivery.createdAt))}
      </span>
      <span className="min-w-0 text-muted-foreground">
        {detailOf(delivery)}
      </span>
    </li>
  );
}

/** An endpoint's latest deliveries, newest first. */
export function DeliveryLog({
  workspaceId,
  endpointId,
}: {
  workspaceId: string;
  endpointId: string;
}) {
  const deliveries = useWebhookDeliveries(workspaceId, endpointId);
  if (deliveries.error) return <FormError error={deliveries.error} />;
  if (!deliveries.data) return <Skeleton className="h-10 w-full" />;
  if (deliveries.data.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Nothing sent yet. Send a test event to try your endpoint.
      </p>
    );
  }
  return (
    <ul className="divide-y" aria-label="Recent deliveries">
      {deliveries.data.map((delivery) => (
        <DeliveryRow key={delivery.id} delivery={delivery} />
      ))}
    </ul>
  );
}
