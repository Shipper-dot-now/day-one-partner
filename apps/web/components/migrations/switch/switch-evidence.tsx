import type { Schemas } from "@dop/api-client";
import { formatMoney } from "@/lib/money";

export function SwitchEvidence({
  connector,
}: {
  connector: Schemas["MigrationConnectorStatus"];
}) {
  const counts = connector.counts;
  return (
    <div className="space-y-2 text-sm text-muted-foreground">
      <p>
        {counts.importedCustomers.toLocaleString()} customers imported:{" "}
        {counts.activeCustomers.toLocaleString()} active,{" "}
        {counts.queuedCustomers.toLocaleString()} queued,{" "}
        {counts.pendingReviewCustomers.toLocaleString()} need review.
      </p>
      {connector.totals.map((total) => (
        <p key={total.currency}>
          {formatMoney(total)} known unpaid commissions
          {BigInt(total.held) > 0n
            ? `, plus ${formatMoney({ amount: total.held, currency: total.currency })} held for review`
            : ""}
          .
        </p>
      ))}
      {counts.unverifiedCommissions > 0 && (
        <p>
          {counts.unverifiedCommissions.toLocaleString()} commission records
          have unresolved amount, currency or status and are excluded from known
          totals.
        </p>
      )}
    </div>
  );
}
