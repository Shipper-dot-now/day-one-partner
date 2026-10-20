"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { FormError } from "@/components/form/form-parts";
import { Button } from "@/components/ui/button";
import { authClient, unwrap } from "@/lib/auth-client";
import { invalidateWorkspace, type WorkspaceMember } from "./queries";

export function RemoveMember({
  workspaceId,
  member,
}: {
  workspaceId: string;
  member: WorkspaceMember;
}) {
  const [confirming, setConfirming] = useState(false);
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: () =>
      unwrap(
        authClient.organization.removeMember({
          organizationId: workspaceId,
          memberIdOrEmail: member.id,
        }),
      ),
    onSuccess: () => invalidateWorkspace(queryClient, workspaceId),
  });
  if (!confirming)
    return (
      <Button variant="ghost" size="sm" onClick={() => setConfirming(true)}>
        Remove
      </Button>
    );
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm">
        Remove {member.user.name}? They will lose access to this workspace.
      </p>
      <FormError error={remove.error} />
      <div className="flex gap-2">
        <Button
          variant="destructive"
          size="sm"
          disabled={remove.isPending}
          onClick={() => remove.mutate()}
        >
          {remove.isPending ? "Removing…" : "Remove member"}
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={remove.isPending}
          onClick={() => setConfirming(false)}
        >
          Keep member
        </Button>
      </div>
    </div>
  );
}
