import type { Schemas } from "@dop/api-client";
import { cn } from "cn";
import type { ReactNode } from "react";
import { basisPointsToPercent } from "@/lib/commission";
import { formatMoney } from "@/lib/money";

type Connector = Schemas["MigrationConnectorStatus"];
type Rule = NonNullable<Connector["programs"][number]["rule"]>;

export function StatusPill({
  done,
  children,
}: {
  done: boolean;
  children: ReactNode;
}) {
  return (
    <span
      role="status"
      className={cn(
        "inline-flex items-center gap-2 rounded-full px-3 py-1 text-sm font-medium",
        done ? "bg-accent text-accent-foreground" : "bg-muted",
      )}
    >
      <i
        className={cn(
          "size-2 rounded-full",
          done ? "bg-primary" : "bg-sun motion-safe:animate-pulse",
        )}
      />
      {children}
    </span>
  );
}

/** The first program's rule as four plain facts, nothing to fill in. */
export function TransferredTerms({ connector }: { connector: Connector }) {
  const rule = connector.programs.find((program) => program.rule)?.rule;
  if (!rule) return null;
  const facts = [
    ["Commission", commission(rule)],
    ["For", duration(rule)],
    ["Hold", `${rule.holdDays} days`],
    ["Credit goes to", attribution(rule)],
  ];
  return (
    <dl className="grid grid-cols-2 overflow-hidden rounded-xl border sm:grid-cols-4 [&>div]:border-border sm:[&>div+div]:border-l max-sm:[&>div:nth-child(n+3)]:border-t max-sm:[&>div:nth-child(even)]:border-l">
      {facts.map(([label, value]) => (
        <div key={label} className="min-w-0 px-4 py-2.5">
          <dt className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
            {label}
          </dt>
          <dd className="font-semibold">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function commission(rule: Rule) {
  if (rule.commissionType === "percentage" && rule.basisPoints !== null) {
    const kind = rule.duration === "once" ? "" : " recurring";
    return `${basisPointsToPercent(rule.basisPoints)}%${kind}`;
  }
  return rule.amount && rule.currency
    ? formatMoney({
        amount: rule.amount,
        currency: rule.currency.toUpperCase(),
      })
    : "Flat amount";
}

function duration(rule: Rule) {
  if (rule.duration === "once") return "First payment";
  if (rule.duration === "lifetime") return "Lifetime";
  return rule.months === 1 ? "1 month" : `${rule.months ?? 0} months`;
}

function attribution(rule: Rule) {
  if (rule.attribution === "first_click") return "First click";
  if (rule.attribution === "last_click") return "Last click";
  return "Not set";
}
