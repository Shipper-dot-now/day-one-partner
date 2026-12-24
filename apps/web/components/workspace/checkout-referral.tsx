"use client";

import { ZapIcon } from "lucide-react";
import { useState } from "react";
import { CodeBlock } from "@/components/code-block";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { CardDescription } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  PROVIDER_LABELS,
  SALE_PROVIDERS,
  type SaleProvider,
} from "@/lib/payment-providers";
import { useConnectedProviders } from "./queries";
import { useDashboardOrigin } from "./tracking-snippet";

const READ_REFERRAL = `// In the browser: read who referred this visitor.
window.DayOnePartner.ready((referral) => {
  // Send \`referral\` along with your "create checkout" request.
});`;

/** Undefined while the dashboard is still loading the programs. */
type ProgramOffers = (string | null)[] | undefined;
type OfferLookup = { origin: string; workspaceId: string };

/** The referred-customer discount line(s) for the Stripe snippet. */
function stripeDiscount(couponIds: ProgramOffers, lookup: OfferLookup) {
  if (couponIds && !couponIds.some(Boolean)) return { before: "", option: "" };
  if (couponIds?.length === 1)
    return {
      before: "",
      option: `\n  // Referred customers get your program's discount.\n  ...(referral && { discounts: [{ coupon: "${couponIds[0]}" }] }),`,
    };
  return {
    before: `
// Ask which discount this referral gets.
const offer = referral
  ? await fetch("${lookup.origin}/v1/track/offer", {
      method: "POST",
      body: JSON.stringify({ key: "${lookup.workspaceId}", referral }),
    }).then((response) => response.json())
  : null;
`,
    option:
      "\n  ...(offer?.coupon && { discounts: [{ coupon: offer.coupon }] }),",
  };
}

/** Stripe's server checkout code, with the referred-customer discount if set. */
function stripeCheckout(couponIds: ProgramOffers, lookup: OfferLookup) {
  const discount = stripeDiscount(couponIds, lookup);
  return `${READ_REFERRAL}

// On your server, when creating the Stripe Checkout Session:${discount.before}
await stripe.checkout.sessions.create({
  // ...your existing options
  // Keep your existing client_reference_id. Merge with any other metadata.
  ...(referral && { metadata: { dop_referral: referral } }),${discount.option}
});`;
}

const PADDLE_CHECKOUT = `// In the browser, where you open the checkout:
window.DayOnePartner.ready((referral) => {
  Paddle.Checkout.open({
    // ...your existing options
    ...(referral && { customData: { dop_referral: referral } }),
  });
});`;

const POLAR_CHECKOUT = `${READ_REFERRAL}

// On your server, when creating the Polar checkout:
await polar.checkouts.create({
  // ...your existing options
  ...(referral && { metadata: { dop_referral: referral } }),
});`;

/** What needs no code with a provider, and the code for a custom checkout. */
type Guide = { hosted: string; custom: string; code: string };

function guides(
  couponIds: ProgramOffers,
  lookup: OfferLookup,
): Record<SaleProvider, Guide> {
  return {
    stripe: {
      hosted: "Using Stripe Payment Links, Pricing Tables or Buy Buttons?",
      custom:
        "Building your own checkout? Include the referral when you create the Checkout Session:",
      code: stripeCheckout(couponIds, lookup),
    },
    paddle: {
      hosted: "Using Paddle buttons (paddle_button)?",
      custom:
        "Opening the checkout with Paddle.js? Pass the referral as custom data. Paddle copies it to the subscription and every renewal:",
      code: PADDLE_CHECKOUT,
    },
    polar: {
      hosted: "Using Polar checkout links?",
      custom:
        "Creating checkouts on your server? Set the referral as metadata on the checkout:",
      code: POLAR_CHECKOUT,
    },
  };
}

/**
 * How the referral reaches the checkout, for each provider a workspace can
 * connect. Opens on the one it has connected, Stripe when none is yet.
 */
export function CheckoutReferral({
  workspaceId,
  couponIds,
}: {
  workspaceId: string;
  /** Distinct offers across all programs, including full price (null). */
  couponIds: ProgramOffers;
}) {
  const connected = useConnectedProviders(workspaceId);
  const [chosen, setChosen] = useState<SaleProvider>();
  const origin = useDashboardOrigin();
  const byProvider = guides(couponIds, { origin, workspaceId });
  return (
    <Tabs
      value={chosen ?? connected?.[0] ?? "stripe"}
      onValueChange={(value) =>
        setChosen(SALE_PROVIDERS.find((provider) => provider === value))
      }
    >
      <TabsList>
        {SALE_PROVIDERS.map((provider) => (
          <TabsTrigger key={provider} value={provider}>
            {PROVIDER_LABELS[provider]}
          </TabsTrigger>
        ))}
      </TabsList>
      {SALE_PROVIDERS.map((provider) => (
        <TabsContent key={provider} value={provider} className="space-y-4 pt-2">
          <Alert>
            <ZapIcon />
            <AlertTitle>{byProvider[provider].hosted}</AlertTitle>
            <AlertDescription>
              You&apos;re done. The script adds the referral to them
              automatically.
            </AlertDescription>
          </Alert>
          <CardDescription>{byProvider[provider].custom}</CardDescription>
          <CodeBlock code={byProvider[provider].code} />
        </TabsContent>
      ))}
    </Tabs>
  );
}
