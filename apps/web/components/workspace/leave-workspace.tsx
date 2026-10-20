"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { SettingsCard } from "@/components/account/settings-card";
import { FormError } from "@/components/form/form-parts";
import { Button } from "@/components/ui/button";
import { authClient, unwrap } from "@/lib/auth-client";
import { queryKeys, type WorkspaceList } from "./queries";

export function LeaveWorkspace({
  workspaceId,
  name,
  lastOwner,
}: {
  workspaceId: string;
  name: string;
  lastOwner: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  const queryClient = useQueryClient();
  const router = useRouter();
  const leave = useMutation({
    mutationFn: () =>
      unwrap(authClient.organization.leave({ organizationId: workspaceId })),
    onSuccess: async () => {
      await Promise.all([
        queryClient.cancelQueries({
          predicate: (query) => query.queryKey[1] === workspaceId,
        }),
        queryClient.cancelQueries({ queryKey: queryKeys.workspaces }),
      ]);
      queryClient.removeQueries({
        predicate: (query) => query.queryKey[1] === workspaceId,
      });
      queryClient.setQueryData<WorkspaceList>(
        queryKeys.workspaces,
        (workspaces) =>
          workspaces?.filter((workspace) => workspace.id !== workspaceId),
      );
      await queryClient.invalidateQueries({
        queryKey: queryKeys.workspaces,
        refetchType: "none",
      });
      router.replace("/");
    },
  });
  return (
    <SettingsCard
      title="Leave workspace"
      description={`Leaving ${name} removes your access. You will need a new invitation to return.`}
    >
      <div className="flex flex-col items-start gap-3">
        {lastOwner ? (
          <p className="text-muted-foreground text-sm">
            You are the only owner.{" "}
            <Link
              className="text-foreground underline underline-offset-4"
              href={`/workspaces/${workspaceId}/team`}
            >
              Make a teammate an owner
            </Link>{" "}
            before leaving.
          </p>
        ) : (
          <LeaveConfirmation
            confirming={confirming}
            pending={leave.isPending}
            onConfirm={() => leave.mutate()}
            onToggle={setConfirming}
          />
        )}
        <FormError error={leave.error} />
      </div>
    </SettingsCard>
  );
}

function LeaveConfirmation({
  confirming,
  pending,
  onConfirm,
  onToggle,
}: {
  confirming: boolean;
  pending: boolean;
  onConfirm: () => void;
  onToggle: (value: boolean) => void;
}) {
  if (!confirming)
    return (
      <Button variant="outline" onClick={() => onToggle(true)}>
        Leave workspace
      </Button>
    );
  return (
    <>
      <p className="text-sm">Leave this workspace and lose access?</p>
      <div className="flex gap-2">
        <Button variant="destructive" disabled={pending} onClick={onConfirm}>
          {pending ? "Leaving…" : "Confirm leave"}
        </Button>
        <Button
          variant="outline"
          disabled={pending}
          onClick={() => onToggle(false)}
        >
          Stay in workspace
        </Button>
      </div>
    </>
  );
}
