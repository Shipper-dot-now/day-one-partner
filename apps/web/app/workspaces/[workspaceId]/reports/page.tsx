"use client";

import { useParams } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { ProgramReport } from "@/components/reports/program-report";

export default function ReportsPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return (
    <>
      <PageHeader
        title="Reports"
        description="Any range of days, split by affiliate, program, link, how customers were credited, traffic source or landing page, next to the period before."
      />
      <ProgramReport workspaceId={workspaceId} />
    </>
  );
}
