"use client";

import { useParams } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { SetupChecklist } from "@/components/workspace/setup-checklist";

export default function OverviewPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return (
    <>
      <PageHeader
        title="Get your program ready"
        description="The steps to your first tracked sale, checked against what is really set up. Skip any and come back whenever you like."
      />
      <SetupChecklist workspaceId={workspaceId} />
    </>
  );
}
