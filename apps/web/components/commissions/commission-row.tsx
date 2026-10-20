"use client";

import type { Schemas } from "@dop/api-client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/money";

type Commission = Schemas["Commission"];

const statusLabels: Record<Commission["status"], string> = {
  pending: "Pending",
  due: "Due",
  held: "Held for review",
  rejected: "Rejected",
  reversed: "Refunded",
};

const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

/** What the commission is worth now, noting refunds that reduced it. */
function Amount({ commission }: { commission: Commission }) {
  const reduced = commission.net.amount !== commission.earned.amount;
  return (
    <span className="tabular-nums">
      {formatMoney(commission.net)}
      {reduced && (
        <span className="text-muted-foreground line-through">
          {" "}
          {formatMoney(commission.earned)}
        </span>
      )}
    </span>
  );
}

export function CommissionRow({
  commission,
  canReview,
  busy,
  onReview,
}: {
  commission: Commission;
  canReview: boolean;
  busy: boolean;
  onReview: (decision: "approve" | "reject") => void;
}) {
  const held = commission.status === "held";
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 text-sm">
      <div className="min-w-0 flex-1">
        <p className="font-medium">{commission.affiliate.name}</p>
        <p className="text-muted-foreground">
          {date.format(new Date(commission.paidAt))} · sale of{" "}
          {formatMoney(commission.sale)}
          {commission.status === "pending" &&
            ` · due ${date.format(new Date(commission.dueAt))}`}
        </p>
        {held && commission.reviewReason && (
          <p className="text-destructive">{commission.reviewReason}</p>
        )}
      </div>
      <Amount commission={commission} />
      <Badge variant={commission.status === "due" ? "default" : "secondary"}>
        {statusLabels[commission.status]}
      </Badge>
      {held && canReview && (
        <div className="flex gap-2">
          <Button size="sm" disabled={busy} onClick={() => onReview("approve")}>
            Approve
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => onReview("reject")}
          >
            Reject
          </Button>
        </div>
      )}
    </li>
  );
}
