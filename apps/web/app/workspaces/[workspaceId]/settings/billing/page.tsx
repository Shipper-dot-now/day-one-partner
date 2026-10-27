"use client";

import { useParams } from "next/navigation";
import { BillingCard } from "@/components/billing/billing-card";
import { PageHeader } from "@/components/page-header";

export default function BillingSettingsPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return (
    <>
      <PageHeader
        title="Billing"
        description="Your plan with Day One Partner and this month's usage."
      />
      <BillingCard workspaceId={workspaceId} />
    </>
  );
}
