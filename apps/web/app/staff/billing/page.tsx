"use client";

import Link from "next/link";
import { Brand } from "@/components/brand";
import { PageHeader } from "@/components/page-header";
import { RequireSession } from "@/components/require-session";
import { BillingTermsPanel } from "@/components/staff/billing-terms-panel";
import { useIsStaff } from "@/components/staff/queries";
import { Button } from "@/components/ui/button";

function StaffBilling() {
  const staff = useIsStaff();
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 p-6 md:p-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <Brand />
        <Button
          variant="outline"
          nativeButton={false}
          render={<Link href="/" />}
        >
          Back to workspace
        </Button>
      </div>
      <PageHeader
        title="Billing terms"
        description="What workspaces pay us once their usage passes the free limit. Staff only."
      />
      {staff ? (
        <BillingTermsPanel />
      ) : (
        <p className="text-muted-foreground">
          This page is for Day One Partner staff.
        </p>
      )}
    </div>
  );
}

export default function StaffBillingPage() {
  return (
    <RequireSession>
      <StaffBilling />
    </RequireSession>
  );
}
