"use client";

import { PageHeader } from "@/components/page-header";
import { BillingTermsPanel } from "./billing-terms-panel";
import { useIsStaff } from "./queries";

/** The billing terms every workspace is on; Day One Partner staff only. */
export function StaffBilling() {
  const staff = useIsStaff();
  return (
    <>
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
    </>
  );
}
