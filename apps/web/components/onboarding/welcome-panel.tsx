import { CheckIcon } from "lucide-react";
import { SELF_HOSTED } from "@/lib/self-hosted";

/** The hosted service's pricing; a self-hosted install charges nothing. */
const pricing = [
  "Free until your affiliates bring in $10,000 a month. No card needed.",
];

const reasons = [
  ...(SELF_HOSTED ? [] : pricing),
  "Works with Stripe, Paddle and Polar: connect in a few clicks and see one sale work end to end.",
  "Set it up yourself, with your developer, or with your AI tool.",
  "Switching? Your affiliates, their links and unpaid balances come with you.",
];

/** Why a company is here, said once, before anything is asked of them. */
export function WelcomePanel() {
  return (
    <section className="flex flex-col gap-6">
      <div className="space-y-3">
        <h1 className="text-balance font-semibold text-3xl tracking-tight">
          Launch your affiliate program today
        </h1>
        <p className="text-muted-foreground">
          Affiliates share your product, your payment provider tells us who
          paid, and we work out what everyone earned.
        </p>
      </div>
      <ul className="space-y-3">
        {reasons.map((reason) => (
          <li key={reason} className="flex gap-3 text-sm">
            <CheckIcon className="mt-0.5 size-4 shrink-0 text-primary" />
            <span>{reason}</span>
          </li>
        ))}
      </ul>
      {!SELF_HOSTED && (
        <p className="text-muted-foreground text-xs">
          At that size, Rewardful and FirstPromoter cost $99 a month (October
          2026).
        </p>
      )}
    </section>
  );
}
