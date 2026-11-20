"use client";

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
