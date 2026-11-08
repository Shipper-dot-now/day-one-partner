"use client";

import { useParams } from "next/navigation";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { ConnectResult } from "@/components/workspace/connect-result";
import {
  offersStripeApp,
  StripeConnectionCard,
} from "@/components/workspace/stripe-connection-card";

export default function StripeSettingsPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return (
    <>
      <PageHeader
        title="Stripe"
        description={
          offersStripeApp(workspaceId)
            ? "Connect the Stripe account your customers pay through, with our Stripe App or a read-only key."
            : "Connect the Stripe account your customers pay through, with a read-only key."
        }
      />
      <Suspense>
        <ConnectResult />
      </Suspense>
      <StripeConnectionCard workspaceId={workspaceId} />
    </>
  );
}
