"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { MailIcon } from "lucide-react";
import { toast } from "sonner";
import { FormError } from "@/components/form/form-parts";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { authClient, unwrap } from "@/lib/auth-client";
import { InviteForm } from "./invite-form";
import { queryKeys, useCanManage, useWorkspace } from "./queries";
import { TeamMember } from "./team-member";

function Row({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <li className="flex items-center gap-3 py-3">
      <Avatar className="size-9">
        <AvatarFallback>{title.slice(0, 1).toUpperCase()}</AvatarFallback>
      </Avatar>
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium text-sm">{title}</p>
        {subtitle && (
          <p className="truncate text-muted-foreground text-sm">{subtitle}</p>
        )}
      </div>
      {children}
    </li>
  );
}

export function TeamPanel({ workspaceId }: { workspaceId: string }) {
  const { data: workspace, isPending, error } = useWorkspace(workspaceId);
  const canManage = useCanManage(workspaceId);
  const { data: session } = authClient.useSession();
  const queryClient = useQueryClient();
  const cancel = useMutation({
    mutationFn: (invitationId: string) =>
      unwrap(authClient.organization.cancelInvitation({ invitationId })),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: queryKeys.workspace(workspaceId),
      }),
    onError: () => toast.error("Couldn't cancel the invitation."),
  });

  if (error) return <FormError error={error} />;
  if (isPending || !workspace) return <Skeleton className="h-64 w-full" />;
  const pending = workspace.invitations.filter((i) => i.status === "pending");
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
              <Row
                key={invitation.id}
                title={invitation.email}
                subtitle="Invitation sent"
              >
                <Badge variant="outline">
                  <MailIcon />
                  Pending
                </Badge>
                {canManage && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => cancel.mutate(invitation.id)}
                  >
                    Cancel
                  </Button>
                )}
              </Row>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
