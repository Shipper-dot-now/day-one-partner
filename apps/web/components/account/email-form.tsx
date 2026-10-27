"use client";

import { useId } from "react";
import { Badge } from "@/components/ui/badge";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SettingsCard } from "./settings-card";

/**
 * The sign-in email, which can't be changed. Everyone signed in has
 * confirmed it with the code we emailed (or through Google).
 */
export function EmailForm({ email }: { email: string }) {
  const id = useId();
  return (
    <SettingsCard
      title="Email address"
      description="Your sign-in email cannot be changed."
    >
      <Field data-disabled>
        <FieldLabel htmlFor={id}>Email address</FieldLabel>
        <Input id={id} type="email" value={email} disabled />
      </Field>
      <div>
        <Badge>Verified</Badge>
      </div>
    </SettingsCard>
  );
}
