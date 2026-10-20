"use client";
import { useId, useState } from "react";
import { useFieldContext } from "@/components/form/context";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
export function ExportFile({ label }: { label: string }) {
  const field = useFieldContext<string>();
  const id = useId();
  const [error, setError] = useState<string | null>(null);
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        type="file"
        accept=".csv,.json"
        onChange={async (event) => {
          const file = event.target.files?.[0];
          setError(null);
          field.handleChange("");
          if (!file) return;
          if (file.size > 1_000_000) {
            setError("Use a file smaller than 1 MB.");
            return;
          }
          try {
            field.handleChange(await file.text());
          } catch {
            setError("Could not read this file. Choose it again.");
          }
        }}
      />
      {error && <FieldError>{error}</FieldError>}
    </Field>
  );
}
