"use client";

import { useState } from "react";
import { toast } from "sonner";
import { ConfirmAction } from "@/components/confirm-action";
import { FormError } from "@/components/form/form-parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { DeliveryLog } from "./delivery-log";
import {
  useDeleteWebhookEndpoint,
  useRollWebhookSecret,
  useSendTestWebhook,
  useUpdateWebhookEndpoint,
  useWebhookEndpoints,
  type WebhookEndpoint,
} from "./queries";
import { SecretOnce } from "./secret-once";

type RowProps = { endpoint: WebhookEndpoint; workspaceId: string };

function EndpointActions({
  endpoint,
  workspaceId,
  onRolled,
  onTested,
}: RowProps & { onRolled: (secret: string) => void; onTested: () => void }) {
  const update = useUpdateWebhookEndpoint(workspaceId, endpoint.id);
  const remove = useDeleteWebhookEndpoint(workspaceId, endpoint.id);
  const roll = useRollWebhookSecret(workspaceId, endpoint.id, onRolled);
  const test = useSendTestWebhook(workspaceId, endpoint.id);
  const failed = (what: string) => () =>
    toast.error(`Couldn't ${what}. Try again.`);
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        size="sm"
        variant="outline"
        disabled={test.isPending}
        onClick={() =>
          test.mutate(undefined, {
            onSuccess: onTested,
            onError: failed("send a test event"),
          })
        }
      >
        Send test event
      </Button>
      <Button
        size="sm"
        variant="outline"
        disabled={update.isPending}
        onClick={() =>
          update.mutate(
            { enabled: !endpoint.enabled },
            { onError: failed("change the endpoint") },
          )
        }
      >
        {endpoint.enabled ? "Disable" : "Enable"}
      </Button>
      <ConfirmAction
        label="Roll secret"
        title="Replace this endpoint's signing secret?"
        description="Requests are signed with the new secret from now on, retries included. Update your receiver right after."
        confirmLabel="Roll secret"
        pending={roll.isPending}
        onConfirm={(close) =>
          roll.mutate(undefined, {
            onSuccess: close,
            onError: failed("roll the secret"),
          })
        }
      />
      <ConfirmAction
        label="Delete"
        title="Delete this endpoint?"
        description="Nothing more is sent to it, and its delivery log goes with it."
        confirmLabel="Delete endpoint"
        pending={remove.isPending}
        onConfirm={(close) =>
          remove.mutate(undefined, {
            onSuccess: close,
            onError: failed("delete the endpoint"),
          })
        }
      />
    </div>
  );
}

function EndpointRow({ endpoint, workspaceId }: RowProps) {
  const [secret, setSecret] = useState<string | null>(null);
  const [showLog, setShowLog] = useState(false);
  const events = endpoint.eventTypes.length
    ? endpoint.eventTypes.join(", ")
    : "every event";
  return (
    <li className="flex flex-col gap-3 py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium break-all">{endpoint.url}</p>
          <p className="text-sm text-muted-foreground">
            {endpoint.description ? `${endpoint.description} · ` : ""}
            {events}
          </p>
        </div>
        <Badge variant={endpoint.enabled ? "secondary" : "outline"}>
          {endpoint.enabled ? "Enabled" : "Disabled"}
        </Badge>
      </div>
      {secret && <SecretOnce secret={secret} />}
      <EndpointActions
        endpoint={endpoint}
        workspaceId={workspaceId}
        onRolled={setSecret}
        onTested={() => setShowLog(true)}
      />
      <div>
        <Button
          size="sm"
          variant="ghost"
          aria-expanded={showLog}
          onClick={() => setShowLog(!showLog)}
        >
          {showLog ? "Hide deliveries" : "Show deliveries"}
        </Button>
        {showLog && (
          <DeliveryLog workspaceId={workspaceId} endpointId={endpoint.id} />
        )}
      </div>
    </li>
  );
}

/** The workspace's endpoints, each with its actions and delivery log. */
export function EndpointList({ workspaceId }: { workspaceId: string }) {
  const endpoints = useWebhookEndpoints(workspaceId);
  if (endpoints.error) return <FormError error={endpoints.error} />;
  if (!endpoints.data) return <Skeleton className="h-16 w-full" />;
  if (endpoints.data.length === 0) {
    return <p className="text-sm text-muted-foreground">No endpoints yet.</p>;
  }
  return (
    <ul className="divide-y">
      {endpoints.data.map((endpoint) => (
        <EndpointRow
          key={endpoint.id}
          endpoint={endpoint}
          workspaceId={workspaceId}
        />
      ))}
    </ul>
  );
}
