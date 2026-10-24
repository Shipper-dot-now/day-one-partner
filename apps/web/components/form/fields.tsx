"use client";

import { ChevronDown } from "lucide-react";
import { type ComponentProps, useId } from "react";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useFieldContext } from "./context";

type FieldChrome = { label: string; description?: string; className?: string };

/** Errors appear once the form has run its validators on this field. */
function useFieldState<T>() {
  const field = useFieldContext<T>();
  const invalid = !field.state.meta.isValid;
  return { field, invalid, errors: field.state.meta.errors };
}

type TextFieldProps = FieldChrome &
  Omit<
    ComponentProps<typeof Input>,
    "id" | "name" | "value" | "onChange" | "onBlur" | "className"
  >;

export function TextField({
  label,
  description,
  className,
  ...inputProps
}: TextFieldProps) {
  const id = useId();
  const { field, invalid, errors } = useFieldState<string>();
  return (
    <Field data-invalid={invalid} className={className}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        {...inputProps}
        id={id}
        name={field.name}
        value={field.state.value}
        onChange={(event) => field.handleChange(event.target.value)}
        onBlur={field.handleBlur}
        aria-invalid={invalid}
      />
      {description && <FieldDescription>{description}</FieldDescription>}
      {invalid && <FieldError errors={errors} />}
    </Field>
  );
}

type TextareaFieldProps = FieldChrome &
  Omit<
    ComponentProps<"textarea">,
    "id" | "name" | "value" | "onChange" | "onBlur" | "className"
  >;

/** Multi-line text, styled like the app's inputs. */
export function TextareaField({
  label,
  description,
  className,
  ...textareaProps
}: TextareaFieldProps) {
  const id = useId();
  const { field, invalid, errors } = useFieldState<string>();
  return (
    <Field data-invalid={invalid} className={className}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <textarea
        rows={4}
        {...textareaProps}
        id={id}
        name={field.name}
        value={field.state.value}
        onChange={(event) => field.handleChange(event.target.value)}
        onBlur={field.handleBlur}
        aria-invalid={invalid}
        className="min-h-24 w-full rounded-lg border border-input bg-background px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive"
      />
      {description && <FieldDescription>{description}</FieldDescription>}
      {invalid && <FieldError errors={errors} />}
    </Field>
  );
}

type SelectFieldProps<T extends string> = FieldChrome & {
  options: ReadonlyArray<{ value: T; label: string }>;
};

/** A native select: accessible and mobile-friendly for short option lists. */
export function SelectField<T extends string>({
  label,
  description,
  className,
  options,
}: SelectFieldProps<T>) {
  const id = useId();
  const { field, invalid, errors } = useFieldState<T>();
  return (
    <Field data-invalid={invalid} className={className}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <div className="relative min-w-0">
        <select
          id={id}
          name={field.name}
          value={field.state.value}
          onChange={(event) => {
            const option = options.find((o) => o.value === event.target.value);
            if (option) field.handleChange(option.value);
          }}
          onBlur={field.handleBlur}
          aria-invalid={invalid}
          className="h-8 w-full min-w-0 appearance-none rounded-lg border border-input bg-background pl-2.5 pr-9 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive"
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <ChevronDown
          className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
      </div>
      {description && <FieldDescription>{description}</FieldDescription>}
      {invalid && <FieldError errors={errors} />}
    </Field>
  );
}
