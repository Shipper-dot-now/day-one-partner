"use client";
import { useId } from "react";
import { useFieldContext } from "@/components/form/context";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";

function localDateTime(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, -1);
}

export function CutoverField() {
  const field = useFieldContext<string>();
  const id = useId();
  const invalid = !field.state.meta.isValid;
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return (
    <Field className="min-w-0" data-invalid={invalid}>
      <FieldLabel htmlFor={id}>Cutover date and time</FieldLabel>
      <Input
        id={id}
        name={field.name}
        type="datetime-local"
        step={new Date(field.state.value).getMilliseconds() ? "0.001" : "1"}
        value={localDateTime(field.state.value)}
        onChange={(event) => {
          const date = new Date(event.target.value);
          field.handleChange(
            Number.isFinite(date.getTime()) ? date.toISOString() : "",
          );
        }}
        onBlur={field.handleBlur}
        aria-invalid={invalid}
        aria-describedby={`${id}-description`}
      />
      <FieldDescription id={`${id}-description`}>
        Times are shown in {timezone}. Choose when you stopped commission
        tracking and payouts in your old platform. Payments at or before this
        time stay with that platform; later payments can earn here. Use the same
        time for every batch.
      </FieldDescription>
      {invalid && <FieldError errors={field.state.meta.errors} />}
    </Field>
  );
}
