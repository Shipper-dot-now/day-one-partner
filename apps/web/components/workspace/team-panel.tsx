"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { MailIcon } from "lucide-react";
import { toast } from "sonner";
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
  const { data: workspace, isPending } = useWorkspace(workspaceId);
  const canManage = useCanManage(workspaceId);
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

  if (isPending || !workspace) return <Skeleton className="h-64 w-full" />;
  const pending = workspace.invitations.filter((i) => i.status === "pending");

  return (
    <div className="flex flex-col gap-6">
      {canManage && <InviteForm workspaceId={workspaceId} />}
      <Card>
        <CardHeader>
          <CardTitle>Members</CardTitle>
          <CardDescription>
            Owners and admins can change settings; members can view.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="divide-y">
            {workspace.members.map((member) => (
              <Row
                key={member.id}
                title={member.user.name}
                subtitle={member.user.email}
              >
                <Badge variant="secondary" className="capitalize">
                  {member.role}
                </Badge>
              </Row>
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
