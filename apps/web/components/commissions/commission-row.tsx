"use client";

import type { Schemas } from "@dop/api-client";
import Link from "next/link";
import { ConfirmAction } from "@/components/confirm-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/money";

import { statusLabels } from "./labels";

type Commission = Schemas["Commission"];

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
  workspaceId,
  canReview,
  busy,
  onReview,
}: {
  commission: Commission;
  workspaceId: string;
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
      <Link
        className="underline underline-offset-4"
        href={`/workspaces/${workspaceId}/commissions/${commission.id}`}
        aria-label={`View commission details for ${commission.affiliate.name}`}
      >
        View details
      </Link>
      <Amount commission={commission} />
      <Badge variant={commission.status === "due" ? "default" : "secondary"}>
        {statusLabels[commission.status]}
      </Badge>
      {held && canReview && (
        <div className="flex gap-2">
          <Button size="sm" disabled={busy} onClick={() => onReview("approve")}>
            Approve
          </Button>
          <ConfirmAction
            label="Reject"
            title={`Reject ${commission.affiliate.name}'s commission?`}
            description="They won't be paid it, and this can't be undone. Approve it instead if the sale is genuine."
            confirmLabel="Reject commission"
            pending={busy}
            onConfirm={(close) => {
              close();
              onReview("reject");
            }}
          />
        </div>
      )}
    </li>
  );
}
