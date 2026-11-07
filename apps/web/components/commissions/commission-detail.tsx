"use client";

import { ApiError } from "@dop/api-client";
import { QueryReadError } from "@/components/query-read-error";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useCanManage } from "@/components/workspace/queries";
import { CommissionAdjustments } from "./adjust-commission";
import { CommissionFacts } from "./commission-facts";
import { CommissionHistory } from "./commission-history";
import { useCommissionDetail } from "./queries";

export function CommissionDetail({
  workspaceId,
  commissionId,
}: {
  workspaceId: string;
  commissionId: string;
}) {
  const query = useCommissionDetail(workspaceId, commissionId);
  const canManage = useCanManage(workspaceId);
  if (query.isPending) return <Skeleton className="h-64 w-full" />;
  if (query.error instanceof ApiError && query.error.status === 404)
    return <p>This commission could not be found in this workspace.</p>;
  if (query.isError && !query.data)
    return (
      <QueryReadError
        subject="commission details"
        retry={() => {
          void query.refetch();
        }}
      />
    );
  if (!query.data) return null;
  return (
    <>
      {query.isError && (
        <QueryReadError
          subject="commission details"
          retry={() => {
            void query.refetch();
          }}
        />
      )}
      <Card>
        <CardHeader>
          <CardTitle>{query.data.commission.affiliate.name}</CardTitle>
        </CardHeader>
        <CardContent>
          <CommissionFacts detail={query.data} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Adjustments</CardTitle>
        </CardHeader>
        <CardContent>
          <CommissionAdjustments
            workspaceId={workspaceId}
            detail={query.data}
            canManage={canManage}
          />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Commission history</CardTitle>
        </CardHeader>
        <CardContent>
          <CommissionHistory detail={query.data} />
        </CardContent>
      </Card>
    </>
  );
}
