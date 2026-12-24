"use client";

import { useParams } from "next/navigation";
import { toast } from "sonner";
import { SettingsCard } from "@/components/account/settings-card";
import { PageHeader } from "@/components/page-header";
import { AddChannelForm } from "@/components/slack/add-channel-form";
import { SlackSteps } from "@/components/slack/slack-steps";
import { EndpointList } from "@/components/webhooks/endpoint-list";
import { useCanManage } from "@/components/workspace/queries";

export default function SlackPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const canManage = useCanManage(workspaceId);
  return (
    <>
      <PageHeader
        title="Slack"
        description="Post your program's events to a Slack channel: new affiliates, commissions and payouts, each as a short message with a link here."
      />
      {canManage ? (
        <>
          <SettingsCard
            title="Add a channel"
            description="Each channel gets the events you pick. Messages that don't get through are retried for about a day."
          >
            <div className="flex flex-col gap-6">
              <SlackSteps />
              <AddChannelForm
                workspaceId={workspaceId}
                onAdded={() =>
                  toast.success(
                    "Channel added. Send a test message to check it.",
                  )
                }
              />
            </div>
          </SettingsCard>
          <SettingsCard
            title="Channels"
            description="Send a test message to check a channel, or turn one off to pause it. If Slack removes the webhook, the channel turns off by itself."
          >
            <EndpointList workspaceId={workspaceId} kind="slack" />
          </SettingsCard>
        </>
      ) : (
        <SettingsCard
          title="Channels"
          description="Ask an owner or admin of this workspace to connect Slack."
        >
          <p className="text-sm text-muted-foreground">
            Only owners and admins can see and change where events are posted.
          </p>
        </SettingsCard>
      )}
    </>
  );
}
