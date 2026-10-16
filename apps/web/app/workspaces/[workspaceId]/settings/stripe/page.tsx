"use client";

import { useParams } from "next/navigation";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { ConnectResult } from "@/components/workspace/connect-result";
import { StripeConnectionCard } from "@/components/workspace/stripe-connection-card";

export default function StripeSettingsPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return (
    <>
      <PageHeader
        title="Stripe"
        description="Connect the Stripe account your customers pay through. It installs the Day One Partner app on your account."
      />
      <Suspense>
        <ConnectResult />
      </Suspense>
      <StripeConnectionCard workspaceId={workspaceId} />
    </>
  );
}
