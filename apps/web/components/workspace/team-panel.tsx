"use client";

import { FormError } from "@/components/form/form-parts";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { authClient } from "@/lib/auth-client";
import { InviteForm } from "./invite-form";
import { useCanManage, useWorkspace } from "./queries";
import { currentInvitations, TeamInvitation } from "./team-invitation";
import { TeamMember } from "./team-member";

export function TeamPanel({ workspaceId }: { workspaceId: string }) {
  const { data: workspace, isPending, error } = useWorkspace(workspaceId);
  const canManage = useCanManage(workspaceId);
  const { data: session } = authClient.useSession();

  if (error) return <FormError error={error} />;
  if (isPending || !workspace) return <Skeleton className="h-64 w-full" />;
  const pending = currentInvitations(workspace.invitations);
  const viewer = workspace.members.find(
    (member) => member.userId === session?.user.id,
  );
  const ownerCount = workspace.members.filter(
    (member) => member.role === "owner",
  ).length;

  return (
    <div className="flex flex-col gap-6">
      {canManage && <InviteForm workspaceId={workspaceId} />}
      <Card>
        <CardHeader>
          <CardTitle>Members</CardTitle>
          <CardDescription>
            Owners and admins can manage members; members can view. Only owners
            can assign or change ownership.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {viewer?.role === "owner" && (
            <p className="mb-3 text-muted-foreground text-sm">
              To transfer ownership, make a teammate an owner first. You can
              then change your role or leave in workspace settings. A workspace
              must keep at least one owner.
            </p>
          )}
          <ul className="divide-y">
            {workspace.members.map((member) => (
              <TeamMember
                key={member.id}
                workspaceId={workspaceId}
                member={member}
                viewer={viewer}
                ownerCount={ownerCount}
              />
            ))}
            {pending.map((invitation) => (
              <TeamInvitation
                key={invitation.id}
                workspaceId={workspaceId}
                invitation={invitation}
                canManage={canManage}
                isOwner={viewer?.role === "owner"}
              />
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
