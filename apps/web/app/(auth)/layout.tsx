import type { ReactNode } from "react";
import { Brand } from "@/components/brand";

/** A sample affiliate's month: what the product keeps track of. */
const statement = [
  {
    label: "Maya Okafor",
    detail: "Pro, annual",
    sale: "$480.00",
    earned: "$96.00",
  },
  {
    label: "Lisbon Labs",
    detail: "Team, annual",
    sale: "$1,200.00",
    earned: "$240.00",
  },
  {
    label: "Refund",
    detail: "Pro, monthly",
    sale: "−$49.00",
    earned: "−$9.80",
  },
];

function SampleStatement() {
  return (
    <div
      aria-hidden
      className="rounded-lg bg-auth-panel-foreground/[0.06] p-5 ring-1 ring-auth-panel-foreground/15"
    >
      <div className="flex items-baseline justify-between text-auth-panel-foreground/70 text-xs uppercase tracking-wider">
        <span>Affiliate statement · October</span>
        <span>20% recurring</span>
      </div>
      <ul className="mt-4 divide-y divide-auth-panel-foreground/10 text-sm tabular-nums">
        {statement.map((row) => (
          <li key={row.label} className="flex items-baseline gap-3 py-2.5">
            <span className="flex-1">
              {row.label}
              <span className="text-auth-panel-foreground/70">
                {" "}
                · {row.detail}
              </span>
            </span>
            <span className="text-auth-panel-foreground/70">{row.sale}</span>
            <span className="w-20 text-right">{row.earned}</span>
          </li>
        ))}
      </ul>
      <div className="mt-2 flex items-baseline justify-between border-auth-panel-foreground/25 border-t pt-3">
        <span className="text-auth-panel-foreground/70 text-sm">
          Owed to affiliates
        </span>
        <span className="font-semibold text-3xl tabular-nums tracking-tight">
          $326.20
        </span>
      </div>
    </div>
  );
}

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-svh lg:grid-cols-[1fr_1.1fr]">
      <div className="flex flex-col gap-4 p-6 md:p-10">
        <Brand />
        <div className="flex flex-1 items-center justify-center">
          <div className="w-full max-w-sm">{children}</div>
        </div>
      </div>
      <div className="hidden flex-col justify-end gap-10 bg-auth-panel p-12 text-auth-panel-foreground lg:flex">
        <p className="max-w-md font-light font-serif text-6xl leading-[1] tracking-tight">
          Every referral, <span className="text-sun">accounted for.</span>
        </p>
        <div className="max-w-md space-y-5">
          <SampleStatement />
          <p className="text-auth-panel-foreground/70 text-sm">
            Sales and refunds come straight from Stripe, Paddle or Polar, so
            commissions are right without spreadsheets. Free until your
            affiliates bring in $10k a month.
          </p>
        </div>
      </div>
    </div>
  );
}
