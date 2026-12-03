"use client";

import { useParams } from "next/navigation";
import { StaffBilling } from "@/components/staff/staff-billing";

/** Billing terms inside the workspace's sidebar, and whether it's free. */
export default function WorkspaceStaffBillingPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return <StaffBilling workspaceId={workspaceId} />;
}
