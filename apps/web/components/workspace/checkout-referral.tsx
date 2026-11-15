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

const READ_REFERRAL = `// In the browser: read who referred this visitor.
window.DayOnePartner.ready((referral) => {
  // Send \`referral\` along with your "create checkout" request.
});`;

/** Stripe's server checkout code, with the referred-customer discount if set. */
function stripeCheckout(couponId: string | null) {
  const discount = couponId
    ? `\n  // Referred customers get your program's discount.\n  ...(referral && { discounts: [{ coupon: "${couponId}" }] }),`
    : "";
  return `${READ_REFERRAL}

// On your server, when creating the Stripe Checkout Session:
await stripe.checkout.sessions.create({
  // ...your existing options
  ...(referral && { client_reference_id: referral }),
  ...(referral && { metadata: { dop_referral: referral } }),${discount}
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

function guides(couponId: string | null): Record<SaleProvider, Guide> {
  return {
    stripe: {
      hosted: "Using Stripe Payment Links, Pricing Tables or Buy Buttons?",
      custom:
        "Building your own checkout? Include the referral when you create the Checkout Session:",
      code: stripeCheckout(couponId),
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
  couponId,
}: {
  workspaceId: string;
  couponId: string | null;
}) {
  const connected = useConnectedProviders(workspaceId);
  const [chosen, setChosen] = useState<SaleProvider>();
  const byProvider = guides(couponId);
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
