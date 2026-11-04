"use client";
import type { Schemas } from "@dop/api-client";
import { useState } from "react";
import { QueryReadError } from "@/components/query-read-error";
import { Button } from "@/components/ui/button";
import { CustomerIssuesDownload } from "./customer-issues";
import { useImportedCustomers } from "./customer-queries";
import { CustomerReview } from "./customer-review";

export function ImportedCustomers({ workspaceId }: { workspaceId: string }) {
  const [cursors, setCursors] = useState<string[]>([]);
  const query = useImportedCustomers(workspaceId, cursors.at(-1));
  if (query.isError)
    return (
      <QueryReadError
        subject="imported customers"
        retry={() => {
          void query.refetch();
        }}
      />
    );
  if (!query.data?.counts.total) return null;
  const { customers, counts, nextCursor } = query.data;
  return (
    <section className="space-y-4" aria-label="Imported customers">
      <div>
        <h2 className="font-semibold">Imported customers</h2>
        <p className="text-muted-foreground text-sm">
          {counts.total} source records · {counts.active} active ·{" "}
          {counts.queued} activating
        </p>
        <p className="text-muted-foreground text-sm">
          {counts.unresolvedReferrer} need referrer review ·{" "}
          {counts.unverifiedBilling} need billing verification
        </p>
        {counts.awaitingPayment + counts.cancelled > 0 && (
          <p className="text-muted-foreground text-sm">
            {notPaying(counts)}: not in Stripe, so nothing to review until they
            pay
          </p>
        )}
        <p className="mt-2 text-sm">
          Customer records are saved even when billing or history needs review.
          Stripe continues charging existing subscriptions. Commission
          processing starts after separate activation.
        </p>
      </div>
      <CustomerIssuesDownload workspaceId={workspaceId} />
      {customers.map((customer) => (
        <CustomerCard
          key={customer.id}
          workspaceId={workspaceId}
          customer={customer}
        />
      ))}
      <div className="flex flex-wrap gap-3">
        <Button
          variant="outline"
          disabled={!cursors.length}
          onClick={() => setCursors((current) => current.slice(0, -1))}
        >
          Previous customers
        </Button>
        <Button
          variant="outline"
          disabled={!nextCursor}
          onClick={() => {
            if (nextCursor) setCursors((current) => [...current, nextCursor]);
          }}
        >
          Next customers
        </Button>
      </div>
    </section>
  );
}
function CustomerCard({
  customer,
  workspaceId,
}: {
  customer: Schemas["ImportedCustomer"];
  workspaceId: string;
}) {
  const { profile } = customer;
  const [open, setOpen] = useState(false);
  return (
    <details
      className="rounded-xl border bg-card p-5"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer break-words text-sm font-medium">
        {profile.email ?? profile.uid ?? profile.id} ·{" "}
        {profile.state ?? "Unknown state"} · {customer.activationStatus}
      </summary>
      <div className="mt-4 space-y-3 break-words text-sm">
        <p>
          {customer.source} · {customer.sourceAccount} ·{" "}
          {customer.livemode ? "Live" : "Test"} · Source referral {profile.id}
        </p>
        <p>
          Referrer:{" "}
          {profile.promoterEmail ?? profile.promoterId ?? "Needs review"} ·
          Campaign: {profile.campaign ?? "Unknown"}
        </p>
        <p>
          Application UID: {profile.uid ?? "Not supplied"} · Stripe customer:{" "}
          {customer.stripeCustomerId ?? "Not verified"}
        </p>
        <p>
          Commission history:{" "}
          {customer.historyKnown
            ? `${customer.commissionedPayments} commissioned payments`
            : "Unknown"}
        </p>
        {customer.issues.length > 0 && (
          <ul className="list-disc space-y-1 pl-5">
            {customer.issues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        )}
        {open && (
          <CustomerReview
            key={customer.revision}
            workspaceId={workspaceId}
            customer={customer}
          />
        )}
      </div>
    </details>
  );
}

/** Customers set apart because they aren't paying, like "3 cancelled". */
function notPaying(counts: { awaitingPayment: number; cancelled: number }) {
  return [
    counts.awaitingPayment > 0 && `${counts.awaitingPayment} haven't paid yet`,
    counts.cancelled > 0 && `${counts.cancelled} cancelled`,
  ]
    .filter(Boolean)
    .join(" · ");
}
