"use client";

import { CheckIcon } from "lucide-react";
import { useState } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  PROVIDER_LABELS,
  SALE_PROVIDERS,
  type SaleProvider,
} from "@/lib/payment-providers";
import { ProviderConnectionCard } from "./provider-connection-card";
import { useConnectedProviders } from "./queries";
import { StripeConnectionCard } from "./stripe-connection-card";

const DESCRIPTIONS = {
  paddle:
    "We read completed transactions and refunds through a webhook we add to your Paddle account, and check hourly for anything it missed.",
  polar:
    "We read paid orders, refunds and disputes through a webhook we add to your Polar organization, and check hourly for anything it missed.",
};

/**
 * One provider's connection at a time, so the page isn't three sets of
 * instructions. Opens on a connected provider, Stripe when none is yet;
 * a tick marks each one that's connected.
 */
export function PaymentProviderTabs({ workspaceId }: { workspaceId: string }) {
  const connected = useConnectedProviders(workspaceId);
  const [chosen, setChosen] = useState<SaleProvider>();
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
            {connected?.includes(provider) && (
              <CheckIcon aria-label="connected" className="text-primary" />
            )}
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value="stripe" className="pt-2">
        <StripeConnectionCard workspaceId={workspaceId} />
      </TabsContent>
      {(["paddle", "polar"] as const).map((provider) => (
        <TabsContent key={provider} value={provider} className="pt-2">
          <ProviderConnectionCard
            workspaceId={workspaceId}
            provider={provider}
            description={DESCRIPTIONS[provider]}
          />
        </TabsContent>
      ))}
    </Tabs>
  );
}
