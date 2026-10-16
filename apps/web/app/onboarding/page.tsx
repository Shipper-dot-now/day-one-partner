"use client";

import { revalidateLogic } from "@tanstack/react-form";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { z } from "zod";
import { Brand } from "@/components/brand";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { RequireSession } from "@/components/require-session";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { queryKeys } from "@/components/workspace/queries";
import { authClient, unwrap } from "@/lib/auth-client";

/** URL-safe slug with a short random suffix, so names never collide. */
const slugFor = (name: string) =>
  `${name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40)}-${crypto.randomUUID().slice(0, 6)}`;

const NewWorkspace = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Enter your company's name.")
    .max(100, "Use at most 100 characters."),
});

type NewWorkspace = z.infer<typeof NewWorkspace>;

function CreateWorkspaceForm() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const create = useMutation({
    mutationFn: ({ name }: NewWorkspace) =>
      unwrap(
        authClient.organization.create({
          name: name.trim(),
          slug: slugFor(name.trim()),
        }),
      ),
    onSuccess: async (workspace) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.workspaces });
      router.replace(`/workspaces/${workspace.id}`);
    },
  });
  const form = useAppForm({
    defaultValues: { name: "" },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: NewWorkspace },
    onSubmit: ({ value }) => submitWith(create, value),
  });

  return (
    <form.AppForm>
      <form.Form className="flex flex-col gap-5">
        <FormError error={create.error} />
        <form.AppField name="name">
          {(field) => (
            <field.TextField
              label="Company name"
              placeholder="Acme Inc."
              autoFocus
              description="Affiliates will see this name. You can change it later."
            />
          )}
        </form.AppField>
        <form.SubmitButton size="lg" pendingLabel="Creating…">
          Create workspace
        </form.SubmitButton>
      </form.Form>
    </form.AppForm>
  );
}

export default function OnboardingPage() {
  return (
    <RequireSession>
      <div className="flex min-h-svh flex-col items-center justify-center gap-8 p-6">
        <Brand />
        <Card className="w-full max-w-md">
          <CardHeader>
            <CardTitle>
              <h1 className="font-semibold text-2xl tracking-tight">
                Create your workspace
              </h1>
            </CardTitle>
            <CardDescription>
              A workspace holds your company&apos;s affiliate program, Stripe
              connection and team.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <CreateWorkspaceForm />
          </CardContent>
        </Card>
      </div>
    </RequireSession>
  );
}
