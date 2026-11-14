import type { Schemas } from "@dop/api-client";
import { describeCommission } from "@/lib/commission";
import { formatMoney } from "@/lib/money";
import { statusLabels } from "./labels";

const PROVIDER_LABELS = {
  stripe: "Stripe",
  paddle: "Paddle",
  polar: "Polar",
} as const;

const date = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

export function CommissionFacts({
  detail,
}: {
  detail: Schemas["CommissionDetail"];
}) {
  const { commission: c, base, rule } = detail;
  const facts = [
    ["Affiliate email", c.affiliate.email],
    ["Status", statusLabels[c.status]],
    ["Customer paid", formatMoney(c.sale)],
    ["Commissionable amount (excluding tax)", formatMoney(base)],
    ["Originally earned", formatMoney(c.earned)],
    ["Net commission", formatMoney(c.net)],
    ["Payment date", date.format(new Date(c.paidAt))],
    ["Due date", date.format(new Date(c.dueAt))],
    [
      "Rule at earning",
      rule ? describeCommission(rule) : "No rule snapshot was recorded.",
    ],
  ];
  return (
    <div className="space-y-6">
      <dl className="grid gap-4 sm:grid-cols-2">
        {facts.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-muted-foreground text-sm">{label}</dt>
            <dd className="break-words font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      {c.reviewReason && (
        <div>
          <p className="text-muted-foreground text-sm">Reason for review</p>
          <p>{c.reviewReason}</p>
        </div>
      )}
      <div className="space-y-2">
        <h3 className="font-medium">
          {PROVIDER_LABELS[c.provider]} references
        </h3>
        <dl className="space-y-3 text-sm">
          {(c.provider === "stripe"
            ? [
                ["Customer", c.stripeCustomerId],
                ["Invoice", c.stripeInvoiceId],
                ["Payment", c.stripePaymentIntentId],
              ]
            : [
                ["Customer", c.providerCustomerId],
                [
                  c.provider === "paddle" ? "Transaction" : "Order",
                  c.providerPaymentId,
                ],
              ]
          ).map(
            ([label, value]) =>
              value && (
                <div key={label}>
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="break-all font-mono">{value}</dd>
                </div>
              ),
          )}
        </dl>
      </div>
    </div>
  );
}
