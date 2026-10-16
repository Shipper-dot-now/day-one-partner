"use client";

import { useParams } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { TeamPanel } from "@/components/workspace/team-panel";

export default function TeamPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return (
    <>
      <PageHeader title="Team" description="Who can manage this workspace." />
      <TeamPanel workspaceId={workspaceId} />
    </>
  );
}
