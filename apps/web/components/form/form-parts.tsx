"use client";

import type { ComponentProps, ReactNode } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useFormContext } from "./context";

/**
 * The `<form>` element: validation is the schema's job, not the browser's,
 * so every form reports errors the same way. It posts, so a submit before
 * the page has loaded can't put what was typed, passwords included, into
 * the address bar and browser history.
 */
export function Form(props: Omit<ComponentProps<"form">, "onSubmit">) {
  const form = useFormContext();
  return (
    <form
      method="post"
      noValidate
      {...props}
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    />
  );
}

type SubmitButtonProps = Omit<
  ComponentProps<typeof Button>,
  "type" | "disabled" | "children"
> & { children: ReactNode; pendingLabel: string };

export function SubmitButton({
  children,
  pendingLabel,
  ...buttonProps
}: SubmitButtonProps) {
  const form = useFormContext();
  return (
    <form.Subscribe selector={(state) => state.isSubmitting}>
      {(isSubmitting) => (
        <Button {...buttonProps} type="submit" disabled={isSubmitting}>
          {isSubmitting ? pendingLabel : children}
        </Button>
      )}
    </form.Subscribe>
  );
}

/** A failure from the server, such as wrong credentials. */
export function FormError({ error }: { error: Error | string | null }) {
  if (!error) return null;
  return (
    <Alert variant="destructive">
      <AlertDescription>
        {typeof error === "string" ? error : error.message}
      </AlertDescription>
    </Alert>
  );
}
