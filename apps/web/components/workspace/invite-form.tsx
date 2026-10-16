"use client";

import { revalidateLogic } from "@tanstack/react-form";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { z } from "zod";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { authClient, unwrap } from "@/lib/auth-client";
import { queryKeys } from "./queries";

const roles = [
  { value: "member", label: "Member" },
  { value: "admin", label: "Admin" },
] as const;

const Invitation = z.object({
  email: z.email("Enter a valid email address."),
  role: z.enum(["member", "admin"]),
});

type Invitation = z.infer<typeof Invitation>;

export function InviteForm({ workspaceId }: { workspaceId: string }) {
  const queryClient = useQueryClient();
  const invite = useMutation({
    mutationFn: (invitation: Invitation) =>
      unwrap(
        authClient.organization.inviteMember({
          ...invitation,
          organizationId: workspaceId,
        }),
      ),
    onSuccess: (_, { email }) => {
      toast.success(`Invitation sent to ${email}`);
      form.reset();
      void queryClient.invalidateQueries({
        queryKey: queryKeys.workspace(workspaceId),
      });
    },
    onError: (error) => toast.error(error.message),
  });
  const form = useAppForm({
    defaultValues: { email: "", role: "member" } as Invitation,
    validationLogic: revalidateLogic(),
    validators: { onDynamic: Invitation },
    onSubmit: ({ value }) => submitWith(invite, value),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Invite a teammate</CardTitle>
        <CardDescription>
          They&apos;ll get an email with a link to join.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form.AppForm>
          <form.Form className="flex flex-col gap-4 sm:flex-row sm:items-start">
            <form.AppField name="email">
              {(field) => (
                <field.TextField
                  label="Email"
                  type="email"
                  placeholder="teammate@company.com"
                  className="flex-1"
                />
              )}
            </form.AppField>
            <form.AppField name="role">
              {(field) => (
                <field.SelectField
                  label="Role"
                  options={roles}
                  className="sm:w-36"
                />
              )}
            </form.AppField>
            <form.SubmitButton pendingLabel="Sending…" className="sm:mt-6.5">
              Send invite
            </form.SubmitButton>
          </form.Form>
        </form.AppForm>
      </CardContent>
    </Card>
  );
}
