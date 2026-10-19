"use client";

import { useMutation } from "@tanstack/react-query";
import { useId } from "react";
import { toast } from "sonner";
import { FormError } from "@/components/form/form-parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { authClient, unwrap } from "@/lib/auth-client";
import { SettingsCard } from "./settings-card";

export function EmailForm({
  email,
  emailVerified,
}: {
  email: string;
  emailVerified: boolean;
}) {
  const id = useId();
  const resend = useMutation({
    mutationFn: () =>
      unwrap(
        authClient.sendVerificationEmail({
          email,
          callbackURL: "/settings/account",
        }),
      ),
    onSuccess: () =>
      toast.success("Check your inbox for a verification email."),
  });
  return (
    <SettingsCard
      title="Email address"
      description="Your sign-in email cannot be changed."
    >
      <Field data-disabled>
        <FieldLabel htmlFor={id}>Email address</FieldLabel>
        <Input id={id} type="email" value={email} disabled />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <Badge variant={emailVerified ? "default" : "secondary"}>
          {emailVerified ? "Verified" : "Not verified"}
        </Badge>
        {!emailVerified && (
          <Button
            variant="outline"
            disabled={resend.isPending}
            onClick={() => resend.mutate()}
          >
            {resend.isPending ? "Requesting…" : "Resend verification email"}
          </Button>
        )}
      </div>
      <FormError error={resend.error} />
    </SettingsCard>
  );
}
