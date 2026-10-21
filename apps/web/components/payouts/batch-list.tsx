"use client";

import { QueryReadError } from "@/components/query-read-error";
import { Skeleton } from "@/components/ui/skeleton";
import { useCanManage } from "@/components/workspace/queries";
import { BatchCard } from "./batch-card";
import { usePayoutBatches } from "./queries";

/** Every payout run, newest first. */
export function PayoutBatches({ workspaceId }: { workspaceId: string }) {
  const batches = usePayoutBatches(workspaceId);
  const canManage = useCanManage(workspaceId);
  if (batches.isError && !batches.data) {
    return (
      <QueryReadError
        subject="payouts"
        retry={() => {
          void batches.refetch();
        }}
      />
    );
  }
  if (!batches.data) return <Skeleton className="h-48 w-full" />;
  if (batches.data.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        No payouts yet. Create one above when someone is owed money.
      </p>
    );
  }
  return (
    <div className="space-y-4">
      {batches.data.map((batch) => (
        <BatchCard
          key={batch.id}
          workspaceId={workspaceId}
          batch={batch}
          canManage={canManage}
        />
      ))}
    </div>
  );
}
