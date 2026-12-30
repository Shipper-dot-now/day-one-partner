"use client";

import type { Schemas } from "@dop/api-client";
import { QueryReadError } from "@/components/query-read-error";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useCanManage } from "@/components/workspace/queries";
import { formatMoney } from "@/lib/money";
import { methodLabels } from "./labels";
import { useCreateBatch, usePayable } from "./queries";

type Payable = Schemas["Payable"];

const isReady = (row: Payable) =>
  (row.profile !== null || row.managed) &&
  row.inPayout === null &&
  row.belowMinimum === null;

function Destination({ row }: { row: Payable }) {
  if (row.managed)
    return (
      <p className="text-muted-foreground">
        {methodLabels.managed} · {row.affiliate.email}
      </p>
    );
  if (!row.profile) {
    return (
      <p className="text-destructive">Hasn&apos;t shared payout details yet</p>
    );
  }
  return (
    <p className="text-muted-foreground">
      {methodLabels[row.profile.method]} · {row.profile.email}
    </p>
  );
}

function PayableRow({
  row,
  showProgram,
}: {
  row: Payable;
  showProgram: boolean;
}) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3 text-sm">
      <div className="min-w-0 flex-1">
        <p className="font-medium">
          {row.affiliate.name}
          {showProgram && (
            <span className="font-normal text-muted-foreground">
              {" "}
              · {row.program.name}
            </span>
          )}
        </p>
        <Destination row={row} />
      </div>
      <span className="tabular-nums">{formatMoney(row.due)}</span>
      {row.inPayout && <Badge variant="secondary">In a payout</Badge>}
      {row.sharesAccountWith && (
        <Badge variant="destructive">
          Same payout account as {row.sharesAccountWith}
        </Badge>
      )}
      {row.belowMinimum && (
        <Badge variant="outline">
          Below the {formatMoney(row.belowMinimum)} minimum
        </Badge>
      )}
    </li>
  );
}

/** Who is owed money now, and the button that pays everyone ready. */
export function PayableCard({ workspaceId }: { workspaceId: string }) {
  const payable = usePayable(workspaceId);
  const canManage = useCanManage(workspaceId);
  const create = useCreateBatch(workspaceId);

  if (payable.isError && !payable.data) {
    return (
      <QueryReadError
        subject="what's owed"
        retry={() => {
          void payable.refetch();
        }}
      />
    );
  }
  if (!payable.data) return <Skeleton className="h-40 w-full" />;
  const rows = payable.data;
  const ready = rows.filter(isReady).length;
  // Someone in two programs has a row for each: name them apart.
  const programs = new Set(rows.map((row) => row.program.id)).size;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Owed now</CardTitle>
        <CardDescription>
          Commissions past their hold period, minus refunds and earlier payouts.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            Nobody is owed money right now.
          </p>
        ) : (
          <ul className="divide-y">
            {rows.map((row) => (
              <PayableRow
                key={`${row.affiliate.id}:${row.due.currency}`}
                row={row}
                showProgram={programs > 1}
              />
            ))}
          </ul>
        )}
      </CardContent>
      {canManage && rows.length > 0 && (
        <CardFooter className="flex flex-wrap items-center gap-3">
          <Button
            disabled={ready === 0 || create.isPending}
            onClick={() => create.mutate()}
          >
            {create.isPending ? "Creating…" : "Create payout"}
          </Button>
          <span className="text-muted-foreground text-sm">
            {ready === 0
              ? "Nobody is ready: they need payout details, no open payout, and at least the program's minimum."
              : `${ready} ready to pay. Nothing is sent until you pay it yourself.`}
          </span>
        </CardFooter>
      )}
    </Card>
  );
}
