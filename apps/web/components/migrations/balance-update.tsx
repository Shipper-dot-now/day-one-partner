"use client";

import { dataOrThrow, type Schemas } from "@dop/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { FormError } from "@/components/form/form-parts";
import { QueryReadError } from "@/components/query-read-error";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { formatMoney } from "@/lib/money";

type Preview = Schemas["MigrationBalanceUpdatePreview"];
type Parts = Preview["changes"][number]["before"];

const path =
  "/v1/workspaces/{workspaceId}/migrations/connectors/{connectorId}/balance-update";

/** Whether the import has brought its balances across, so they can be updated. */
export function canUpdateBalances(
  connector: Pick<
    Schemas["MigrationConnectorStatus"],
    "cutoverAt" | "status" | "phase" | "sourceStoppedAt"
  >,
) {
  return (
    Boolean(connector.cutoverAt && !connector.sourceStoppedAt) &&
    ["completed", "attention"].includes(connector.status) &&
    ["billing", "activate", "finish"].includes(connector.phase)
  );
}

/**
 * Brings an import's opening balances up to the import's current rules
 * (owed now, pending until the source's date, or held for review), shown
 * first and applied only once confirmed. Nothing is imported again.
 */
export function BalanceUpdate({
  workspaceId,
  connectorId,
}: {
  workspaceId: string;
  connectorId: string;
}) {
  const [open, setOpen] = useState(false);
  const params = { path: { workspaceId, connectorId } };
  const queries = useQueryClient();
  const preview = useQuery({
    queryKey: ["migration-balance-update", workspaceId, connectorId],
    queryFn: ({ signal }) => dataOrThrow(api.GET(path, { params, signal })),
    enabled: open,
    staleTime: 0,
  });
  const apply = useMutation({
    mutationFn: (fingerprint: string) =>
      dataOrThrow(api.POST(path, { params, body: { fingerprint } })),
    onSuccess: ({ updated }) => {
      toast.success(
        `Updated ${updated.toLocaleString()} ${updated === 1 ? "affiliate's" : "affiliates'"} balances`,
      );
      setOpen(false);
      void queries.invalidateQueries();
    },
  });
  if (!open)
    return (
      <div className="space-y-1">
        <Button variant="outline" onClick={() => setOpen(true)}>
          Update balances
        </Button>
        <p className="text-muted-foreground text-xs">
          Applies the import&apos;s current rules to the balances it brought
          across. You see the changes before anything is saved.
        </p>
      </div>
    );
  return (
    <div className="space-y-3 rounded-lg border p-4 text-sm">
      <p className="font-medium">Update balances</p>
      {preview.isPending && <Skeleton className="h-24 w-full" />}
      {preview.isError && (
        <QueryReadError
          subject="the update"
          retry={() => void preview.refetch()}
        />
      )}
      {preview.data && <Changes preview={preview.data} />}
      <FormError error={apply.error} />
      <div className="flex flex-wrap gap-2">
        {preview.data && preview.data.changes.length > 0 && (
          <Button
            disabled={apply.isPending}
            onClick={() =>
              preview.data && apply.mutate(preview.data.fingerprint)
            }
          >
            {apply.isPending ? "Updating…" : "Apply these changes"}
          </Button>
        )}
        <Button variant="outline" onClick={() => setOpen(false)}>
          {preview.data?.changes.length ? "Cancel" : "Close"}
        </Button>
      </div>
    </div>
  );
}

function Changes({ preview }: { preview: Preview }) {
  return (
    <>
      {preview.changes.length === 0 ? (
        <p>
          {preview.skipped.length
            ? "Review the balances listed below before applying changes."
            : "Every balance already matches the current rules."}
        </p>
      ) : (
        <ul className="divide-y">
          {preview.changes.map((change) => (
            <li
              key={`${change.affiliate.id}:${change.before.owed.currency}`}
              className="py-2"
            >
              <span className="font-medium">{change.affiliate.name}</span>{" "}
              <span className="text-muted-foreground">
                {change.affiliate.email}
              </span>
              <p className="tabular-nums">
                {describe(change.before)} → {describe(change.after)}
              </p>
            </li>
          ))}
        </ul>
      )}
      {preview.skipped.length > 0 && (
        <details>
          <summary className="cursor-pointer">
            {preview.skipped.length.toLocaleString()} left as they are
          </summary>
          <ul className="mt-2 space-y-1 text-muted-foreground">
            {preview.skipped.map((skip) => (
              <li key={skip.referrer}>
                {skip.affiliate?.name ?? "An affiliate"}: {skip.message}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

/** "$309.30 owed + $29.70 pending", leaving out empty parts. */
function describe(parts: Parts) {
  const shown = (["owed", "pending", "held"] as const)
    .filter((part) => BigInt(parts[part].amount) !== 0n)
    .map((part) => `${formatMoney(parts[part])} ${part}`);
  return shown.length ? shown.join(" + ") : formatMoney(parts.owed);
}
