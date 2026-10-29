"use client";

import { toast } from "sonner";
import { ConfirmAction } from "@/components/confirm-action";
import { FormError } from "@/components/form/form-parts";
import { Skeleton } from "@/components/ui/skeleton";
import { type ApiKey, useApiKeys, useRevokeApiKey } from "./queries";

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

function KeyRow({
  apiKey,
  workspaceId,
}: {
  apiKey: ApiKey;
  workspaceId: string;
}) {
  const revoke = useRevokeApiKey(workspaceId);
  const lastUsed = apiKey.lastUsedAt
    ? `last used ${dateFormat.format(new Date(apiKey.lastUsedAt))}`
    : "never used";
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div className="min-w-0">
        <p className="font-medium">{apiKey.name}</p>
        <p className="text-sm text-muted-foreground">
          <code>{apiKey.start}…</code> · made by {apiKey.createdBy.name}{" "}
          {dateFormat.format(new Date(apiKey.createdAt))} · {lastUsed}
        </p>
      </div>
      <ConfirmAction
        label="Revoke"
        title={`Revoke "${apiKey.name}"?`}
        description="Anything using this key stops working at once. You can create a new one at any time."
        confirmLabel="Revoke key"
        pending={revoke.isPending}
        onConfirm={(close) =>
          revoke.mutate(apiKey.id, {
            onSuccess: close,
            onError: () => toast.error("Couldn't revoke the key. Try again."),
          })
        }
      />
    </li>
  );
}

/** The workspace's keys, each with when it was last used and a revoke. */
export function ApiKeyList({ workspaceId }: { workspaceId: string }) {
  const keys = useApiKeys(workspaceId);
  if (keys.error) return <FormError error={keys.error} />;
  if (!keys.data) return <Skeleton className="h-16 w-full" />;
  if (keys.data.length === 0) {
    return <p className="text-sm text-muted-foreground">No API keys yet.</p>;
  }
  return (
    <ul className="divide-y">
      {keys.data.map((apiKey) => (
        <KeyRow key={apiKey.id} apiKey={apiKey} workspaceId={workspaceId} />
      ))}
    </ul>
  );
}
