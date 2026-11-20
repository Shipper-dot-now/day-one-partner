"use client";

import { useParams } from "next/navigation";
import { ExportButton } from "@/components/exports/export-button";
import { PageHeader } from "@/components/page-header";
import { ProgramStats } from "@/components/stats/program-stats";

export default function StatsPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return (
    <>
      <PageHeader
        title="Stats"
        description="Clicks, referred customers and conversion rate across your affiliates."
        actions={
          <ExportButton
            workspaceId={workspaceId}
            kind="customers"
            label="Export referred customers"
          />
        }
      />
      <ProgramStats workspaceId={workspaceId} />
    </>
  );
}
