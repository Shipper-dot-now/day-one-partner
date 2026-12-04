"use client";

import { useParams } from "next/navigation";
import { SettingsCard } from "@/components/account/settings-card";
import { FormError } from "@/components/form/form-parts";
import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { BrandingCard } from "@/components/workspace/branding-card";
import { CompanyForm } from "@/components/workspace/company-form";
import { CustomDomainCard } from "@/components/workspace/custom-domain-card";
import { LeaveWorkspace } from "@/components/workspace/leave-workspace";
import { useCanManage, useWorkspace } from "@/components/workspace/queries";
import { authClient } from "@/lib/auth-client";

export default function WorkspaceSettingsPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const { data: workspace, error } = useWorkspace(workspaceId);
  const { data: session } = authClient.useSession();
  const canManage = useCanManage(workspaceId);
  const member = workspace?.members.find(
    (item) => item.userId === session?.user.id,
  );
  const owners = workspace?.members.filter((item) => item.role === "owner");
  return (
    <>
      <PageHeader
        title="Workspace settings"
        description="Company details and your membership."
      />
      <FormError error={error} />
      {!workspace && !error && <Skeleton className="h-64 w-full" />}
      {workspace && (
        <>
          {canManage ? (
            <CompanyForm
              key={`company:${workspaceId}`}
              workspaceId={workspaceId}
              name={workspace.name}
            />
          ) : (
            <SettingsCard
              title="Company"
              description="Ask an owner or admin to change the company name."
            >
              <p className="text-sm">{workspace.name}</p>
            </SettingsCard>
          )}
          <BrandingCard
            key={`brand:${workspaceId}`}
            workspaceId={workspaceId}
            name={workspace.name}
          />
          <CustomDomainCard
            key={`domain:${workspaceId}`}
            workspaceId={workspaceId}
          />
          <LeaveWorkspace
            key={`leave:${workspaceId}`}
            workspaceId={workspaceId}
            name={workspace.name}
            lastOwner={member?.role === "owner" && owners?.length === 1}
          />
        </>
      )}
    </>
  );
}
