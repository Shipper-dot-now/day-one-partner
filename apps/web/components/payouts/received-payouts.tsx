"use client";

import type { Schemas } from "@dop/api-client";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { formatMoney } from "@/lib/money";
import { methodLabels } from "./labels";
import { useReceivedPayouts } from "./portal-queries";

const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

/** Payments the affiliate has received, once there are any. */
export function ReceivedPayouts() {
  const { data: payouts } = useReceivedPayouts();
  return <PayoutList payouts={payouts} />;
}

/** A list of payments received, newest first; nothing before the first. */
export function PayoutList({
  payouts,
}: {
  payouts: Schemas["ReceivedPayout"][] | undefined;
}) {
  if (!payouts || payouts.length === 0) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Payments received</h2>
        </CardTitle>
        <CardDescription>Newest first.</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {payouts.map((payout) => (
            <li
              key={payout.id}
              className="flex items-center justify-between gap-4 py-3 text-sm"
            >
              <div>
                <p className="font-medium">{payout.companyName}</p>
                <p className="text-muted-foreground">
                  {date.format(new Date(payout.paidAt))} · via{" "}
                  {methodLabels[payout.method]}
                </p>
              </div>
              <span className="tabular-nums">{formatMoney(payout.amount)}</span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
