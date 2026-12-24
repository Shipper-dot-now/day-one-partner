"use client";

import { useParams } from "next/navigation";
import { SettingsCard } from "@/components/account/settings-card";
import { ComposeForm } from "@/components/announcements/compose-form";
import { AnnouncementHistory } from "@/components/announcements/history";
import { PageHeader } from "@/components/page-header";
import { useCanManage } from "@/components/workspace/queries";

export default function AnnouncementsPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const canManage = useCanManage(workspaceId);
  return (
    <>
      <PageHeader
        title="Announcements"
        description="Email your approved affiliates: new offers, product launches, fresh banners. Sent in your company's name, with your logo and colour."
      />
      {canManage ? (
        <SettingsCard
          title="New announcement"
          description="Send yourself a test first. At most 3 announcements a day; anyone who stops your emails is left out."
        >
          <ComposeForm workspaceId={workspaceId} />
        </SettingsCard>
      ) : (
        <SettingsCard
          title="New announcement"
          description="Ask an owner or admin of this workspace to send one."
        >
          <p className="text-sm text-muted-foreground">
            Only owners and admins can email affiliates.
          </p>
        </SettingsCard>
      )}
      <SettingsCard title="Sent" description="The latest 50, newest first.">
        <AnnouncementHistory workspaceId={workspaceId} />
      </SettingsCard>
    </>
  );
}
