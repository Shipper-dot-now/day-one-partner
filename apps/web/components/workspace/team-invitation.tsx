"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { MailIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { FormError } from "@/components/form/form-parts";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { authClient, unwrap } from "@/lib/auth-client";
import { queryKeys, type Workspace } from "./queries";

type Invitation = Workspace["invitations"][number];
const roleSchema = z.enum(["member", "admin", "owner"]);
const dates = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

/** Re-inviting an expired address creates a new invitation in Better Auth. */
export function currentInvitations(invitations: Invitation[]) {
  const latest = new Map<string, Invitation>();
  for (const invitation of invitations) {
    const key = invitation.email.toLowerCase();
    const previous = latest.get(key);
    if (
      !previous ||
      new Date(invitation.createdAt).getTime() >
        new Date(previous.createdAt).getTime() ||
      (new Date(invitation.createdAt).getTime() ===
        new Date(previous.createdAt).getTime() &&
        new Date(invitation.expiresAt).getTime() >
          new Date(previous.expiresAt).getTime())
    ) {
      latest.set(key, invitation);
    }
  }
  return [...latest.values()].filter(
    (invitation) => invitation.status === "pending",
  );
}

function useExpired(expiresAt: Date) {
  const [now, setNow] = useState(Date.now);
  const expiry = new Date(expiresAt).getTime();
  useEffect(() => {
    if (expiry <= now) return;
    const timer = window.setTimeout(
      () => setNow(Date.now()),
      Math.min(expiry - Date.now() + 1, 2_147_483_647),
    );
    return () => window.clearTimeout(timer);
  }, [expiry, now]);
  return expiry <= now;
}

function useInvitationActions(workspaceId: string, invitation: Invitation) {
  const queryClient = useQueryClient();
  const refresh = () =>
    queryClient.invalidateQueries({
      queryKey: queryKeys.workspace(workspaceId),
    });
  const resend = useMutation({
    mutationFn: () =>
      unwrap(
        authClient.organization.inviteMember({
          organizationId: workspaceId,
          email: invitation.email,
          role: roleSchema.parse(invitation.role),
          resend: true,
        }),
      ),
    onSuccess: async () => {
      toast.success(`Invitation email queued for ${invitation.email}`);
      await refresh();
    },
  });
  const cancel = useMutation({
    mutationFn: () =>
      unwrap(
        authClient.organization.cancelInvitation({
          invitationId: invitation.id,
        }),
      ),
    onSuccess: refresh,
  });
  return { resend, cancel };
}

export function TeamInvitation({
  workspaceId,
  invitation,
  canManage,
  isOwner,
}: {
  workspaceId: string;
  invitation: Invitation;
  canManage: boolean;
  isOwner: boolean;
}) {
  const expired = useExpired(invitation.expiresAt);
  const { resend, cancel } = useInvitationActions(workspaceId, invitation);
  const busy = resend.isPending || cancel.isPending;
  const canResend =
    roleSchema.safeParse(invitation.role).success &&
    (invitation.role !== "owner" || isOwner);
  return (
    <li className="flex flex-wrap items-center gap-3 py-3">
      <Avatar className="size-9">
        <AvatarFallback>
          {invitation.email.slice(0, 1).toUpperCase()}
        </AvatarFallback>
      </Avatar>
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium text-sm">{invitation.email}</p>
        <p className="text-muted-foreground text-sm">
          {invitation.role} · {expired ? "Expired" : "Expires"}{" "}
          <time dateTime={new Date(invitation.expiresAt).toISOString()}>
            {dates.format(new Date(invitation.expiresAt))}
          </time>
        </p>
        <FormError error={resend.error ?? cancel.error} />
      </div>
      <Badge variant="outline">
        <MailIcon />
        {expired ? "Expired" : "Pending"}
      </Badge>
      {canManage && (
        <>
          {canResend && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => {
                cancel.reset();
                resend.mutate();
              }}
            >
              {resend.isPending ? "Queueing…" : "Resend"}
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => {
              resend.reset();
              cancel.mutate();
            }}
          >
            {cancel.isPending ? "Canceling…" : "Cancel"}
          </Button>
        </>
      )}
    </li>
  );
}
