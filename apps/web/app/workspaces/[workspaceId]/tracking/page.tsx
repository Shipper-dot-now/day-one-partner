"use client";

import { useParams } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { TrackingInstructions } from "@/components/workspace/tracking-instructions";

export default function TrackingPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return (
    <>
      <PageHeader
        title="Tracking"
        description="Remember which affiliate sent each visitor, and pass it to Stripe at checkout."
      />
      <TrackingInstructions workspaceId={workspaceId} />
    </>
  );
}
