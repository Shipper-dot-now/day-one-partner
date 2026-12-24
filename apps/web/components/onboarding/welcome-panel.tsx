import { CheckIcon } from "lucide-react";
import { SELF_HOSTED } from "@/lib/self-hosted";

/** The hosted service's pricing, as on dayonepartner.com. */
const pricing = [
  "Free until your business makes $10,000 a month. Then it's $49 a month.",
  "Card required. We don't charge it before you pass $10k MRR, and we email you first.",
];

const selfHosted = ["Free on your own server. No card, no limit."];

const reasons = [
  ...(SELF_HOSTED ? selfHosted : pricing),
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
            <span className="text-pretty">{reason}</span>
          </li>
        ))}
      </ul>
      {!SELF_HOSTED && (
        <p className="text-pretty text-muted-foreground text-xs">
          Rewardful and FirstPromoter start at $49 a month from day one (October
          2026).
        </p>
      )}
    </section>
  );
}
