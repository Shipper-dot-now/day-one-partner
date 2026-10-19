"use client";

import { revalidateLogic } from "@tanstack/react-form";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { authClient, unwrap } from "@/lib/auth-client";
import { invalidateWorkspace, type WorkspaceMember } from "./queries";

const schema = z.object({ role: z.enum(["member", "admin", "owner"]) });
const roles = [
  { value: "member", label: "Member" },
  { value: "admin", label: "Admin" },
  { value: "owner", label: "Owner" },
] as const;

export function MemberRoleForm({
  workspaceId,
  member,
  isOwner,
}: {
  workspaceId: string;
  member: WorkspaceMember;
  isOwner: boolean;
}) {
  const queryClient = useQueryClient();
  const update = useMutation({
    mutationFn: ({ role }: z.infer<typeof schema>) =>
      unwrap(
        authClient.organization.updateMemberRole({
          organizationId: workspaceId,
          memberId: member.id,
          role,
        }),
      ),
    onSuccess: () => invalidateWorkspace(queryClient, workspaceId),
  });
  const form = useAppForm({
    defaultValues: { role: member.role },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: schema },
    onSubmit: ({ value }) => submitWith(update, value),
  });
  return (
    <form.AppForm>
      <form.Form className="flex flex-col gap-2">
        <div className="flex items-end gap-2">
          <form.AppField name="role">
            {(field) => (
              <field.SelectField
                label={`Role for ${member.user.name}`}
                options={isOwner ? roles : roles.slice(0, 2)}
                className="w-36"
              />
            )}
          </form.AppField>
          <form.SubmitButton pendingLabel="Saving…" variant="outline" size="sm">
            Save role
          </form.SubmitButton>
        </div>
        <FormError error={update.error} />
        {update.isSuccess && (
          <p role="status" className="text-muted-foreground text-xs">
            Role updated.
          </p>
        )}
      </form.Form>
    </form.AppForm>
  );
}
