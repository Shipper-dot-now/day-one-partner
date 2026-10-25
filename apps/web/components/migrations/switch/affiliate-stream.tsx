import type { Schemas } from "@dop/api-client";
import { formatMoney } from "@/lib/money";

export function AffiliateStream({
  connector,
}: {
  connector: Schemas["MigrationConnectorStatus"];
}) {
  const people = connector.recentAffiliates ?? [];
  if (!people.length) return null;
  return (
    <section
      className="rounded-xl border bg-card p-4"
      aria-label="Affiliates found"
    >
      <p className="mb-3 font-mono text-xs uppercase tracking-wider text-muted-foreground">
        Your affiliates, coming across
      </p>
      <ul className="divide-y" aria-live="polite">
        {people.map((person) => (
          <li
            key={person.id}
            className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
          >
            <span className="min-w-0 break-words font-medium">
              {person.name}
            </span>
            <span className="text-muted-foreground">
              {person.customers.toLocaleString()} referrals
            </span>
            <span className="tabular-nums">
              {person.totals.length
                ? person.totals
                    .map((total) =>
                      formatMoney({
                        ...total,
                        amount: (
                          BigInt(total.amount) + BigInt(total.held)
                        ).toString(),
                      }),
                    )
                    .join(" · ")
                : "Balance not verified"}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
