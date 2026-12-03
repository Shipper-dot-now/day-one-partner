"use client";

import { PageHeader } from "@/components/page-header";
import { BillingTermsPanel } from "./billing-terms-panel";
import { FreeWorkspaceCard } from "./free-workspace-card";
import { useIsStaff } from "./queries";

/**
 * The billing terms every workspace is on; Day One Partner staff only.
 * Opened from a workspace, it can also make that workspace free.
 */
export function StaffBilling({ workspaceId }: { workspaceId?: string }) {
  const staff = useIsStaff();
  return (
    <>
      <PageHeader
        title="Billing terms"
        description="What workspaces pay us once their usage passes the free limit. Staff only."
      />
      {staff ? (
        <div className="flex flex-col gap-6">
          {workspaceId && <FreeWorkspaceCard workspaceId={workspaceId} />}
          <BillingTermsPanel />
        </div>
      ) : (
        <p className="text-muted-foreground">
          This page is for Day One Partner staff.
        </p>
      )}
    </>
  );
}
