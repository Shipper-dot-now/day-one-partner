"use client";

import Link from "next/link";
import { formatMoney } from "@/lib/money";
import { openingTotals } from "@/lib/opening-balances";
import { useOpeningBalances } from "./queries";

/**
 * What each affiliate was owed when they came across from another
 * platform. These count in the totals above but aren't commissions earned
 * here, so the list below doesn't show them.
 */
export function OpeningBalances({ workspaceId }: { workspaceId: string }) {
  const balances = useOpeningBalances(workspaceId);
  const rows = balances.data ?? [];
  if (!rows.length) return null;
  const totals = openingTotals(rows);
  return (
    <details className="rounded-xl border p-5">
      <summary className="cursor-pointer text-sm font-medium">
        Imported opening balances: {rows.length.toLocaleString()}{" "}
        {rows.length === 1 ? "affiliate" : "affiliates"},{" "}
        {totals.map(({ owed }) => formatMoney(owed)).join(" + ")} owed
        {totals.some(({ pending }) => BigInt(pending.amount) !== 0n) &&
          `, ${totals
            .map(({ pending }) => formatMoney(pending))
            .join(" + ")} pending`}
      </summary>
      <p className="mt-3 text-sm text-muted-foreground">
        What each affiliate was owed when they came across. It counts in the
        totals above. Pending is what the old platform hadn't made due yet: it
        becomes owed when its hold period ends. Held balances wait for your
        review: <ImportLink workspaceId={workspaceId} />.
      </p>
      <ul className="mt-4 divide-y">
        {rows.map((row) => (
          <li
            key={`${row.affiliate.id}:${row.owed.currency}`}
            className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2.5 text-sm"
          >
            <span className="min-w-0">
              <span className="font-medium">{row.affiliate.name}</span>{" "}
              <span className="text-muted-foreground">
                {row.affiliate.email}
              </span>
            </span>
            <span className="tabular-nums whitespace-nowrap">
              {formatMoney(row.owed)}
              {BigInt(row.pending.amount) !== 0n && (
                <span className="text-muted-foreground">
                  {" "}
                  + {formatMoney(row.pending)} pending
                </span>
              )}
              {BigInt(row.held.amount) !== 0n && (
                <span className="text-muted-foreground">
                  {" "}
                  + {formatMoney(row.held)} held
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}

function ImportLink({ workspaceId }: { workspaceId: string }) {
  return (
    <Link
      href={`/workspaces/${workspaceId}/migrations`}
      className="underline underline-offset-4"
    >
      release or reverse them on the Import page
    </Link>
  );
}

/**
 * Imported balances held for review, for the empty "Needs review" list:
 * they aren't commissions, so they're reviewed on the Import page.
 */
export function HeldOpeningBalances({ workspaceId }: { workspaceId: string }) {
  const balances = useOpeningBalances(workspaceId);
  const rows = (balances.data ?? []).filter(
    (row) => BigInt(row.held.amount) !== 0n,
  );
  if (!rows.length) return null;
  const amounts = openingTotals(rows).map((total) => formatMoney(total.held));
  return (
    <p className="mt-2 text-muted-foreground text-sm">
      {rows.length.toLocaleString()} imported{" "}
      {rows.length === 1 ? "balance is" : "balances are"} held for review (
      {amounts.join(" + ")}): <ImportLink workspaceId={workspaceId} />.
    </p>
  );
}
