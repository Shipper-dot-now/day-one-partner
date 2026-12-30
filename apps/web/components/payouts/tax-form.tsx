"use client";

import type { Schemas } from "@dop/api-client";
import { revalidateLogic } from "@tanstack/react-form";
import { z } from "zod";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { Button } from "@/components/ui/button";
import { problemsOr, useSubmitTaxForm } from "./managed-queries";

const formTypes = [
  {
    value: "W-9",
    label: "W-9: I'm a US person (citizen, resident or company)",
  },
  { value: "W-8BEN", label: "W-8BEN: I'm an individual outside the US" },
  { value: "W-8BEN-E", label: "W-8BEN-E: I'm a business outside the US" },
] as const;

const w9Classes = [
  { value: "individual", label: "Individual or sole proprietor" },
  { value: "c_corporation", label: "C corporation" },
  { value: "s_corporation", label: "S corporation" },
  { value: "partnership", label: "Partnership" },
  { value: "trust_estate", label: "Trust or estate" },
  { value: "llc", label: "Limited liability company" },
] as const;

const w8eTypes = [
  { value: "corporation", label: "Corporation" },
  { value: "partnership", label: "Partnership" },
  { value: "disregarded_entity", label: "Disregarded entity" },
  { value: "trust", label: "Trust" },
] as const;

const required = (what: string) => z.string().trim().min(1, what).max(200);
const optional = z.string().trim().max(200);

const TaxFormValues = z
  .object({
    formType: z.enum(["W-9", "W-8BEN", "W-8BEN-E"]),
    legalName: required("Enter the name as on your tax return."),
    businessName: optional,
    entityType: optional,
    country: z.string().regex(/^[A-Z]{2}$/, "Choose a country."),
    line1: required("Enter your street address."),
    line2: optional,
    city: required("Enter your city."),
    region: optional,
    postalCode: z.string().trim().max(20),
    addressCountry: z.string().regex(/^[A-Z]{2}$/, "Choose a country."),
    taxId: z.string().trim().max(40),
    dateOfBirth: z.union([z.literal(""), z.iso.date("Use YYYY-MM-DD.")]),
    signatureName: required("Type your full name to sign."),
  })
  .superRefine((value, ctx) => {
    const problem = (path: string, message: string) =>
      ctx.addIssue({ code: "custom", path: [path], message });
    if (
      value.formType === "W-9" &&
      !/^\d{3}-?\d{2}-?\d{4}$|^\d{2}-?\d{7}$/.test(value.taxId)
    )
      problem("taxId", "Enter your SSN (123-45-6789) or EIN (12-3456789).");
    if (value.formType !== "W-8BEN" && !value.entityType)
      problem("entityType", "Choose one.");
    if (value.formType === "W-8BEN" && !value.taxId && !value.dateOfBirth)
      problem("dateOfBirth", "Without a tax id, enter your date of birth.");
  });

type Values = z.input<typeof TaxFormValues>;

const empty = (value: string) => (value.trim() ? value.trim() : null);

/** The form as the API takes it: blanks become nulls, certified on signing. */
function toInput(
  value: z.output<typeof TaxFormValues>,
): Schemas["TaxFormInput"] {
  return {
    formType: value.formType,
    legalName: value.legalName,
    businessName: empty(value.businessName),
    entityType: value.formType === "W-8BEN" ? null : empty(value.entityType),
    country: value.country,
    address: {
      line1: value.line1,
      line2: empty(value.line2),
      city: value.city,
      region: empty(value.region),
      postalCode: empty(value.postalCode),
      country: value.addressCountry,
    },
    taxId: empty(value.taxId),
    dateOfBirth: empty(value.dateOfBirth),
    signatureName: value.signatureName,
    certified: true,
  };
}

function TypeFields({
  form,
  formType,
}: {
  form: ReturnType<typeof useTaxForm>["form"];
  formType: Values["formType"];
}) {
  const us = formType === "W-9";
  return (
    <>
      {formType !== "W-8BEN" && (
        <form.AppField name="entityType">
          {(field) => (
            <field.SelectField
              label={us ? "Federal tax classification" : "Type of entity"}
              options={[
                { value: "", label: "Choose one" },
                ...(us ? w9Classes : w8eTypes),
              ]}
            />
          )}
        </form.AppField>
      )}
      <form.AppField name="taxId">
        {(field) => (
          <field.TextField
            label={us ? "SSN or EIN" : "Tax id in your country (optional)"}
            autoComplete="off"
            description="Encrypted, and only its last 4 characters are shown again."
          />
        )}
      </form.AppField>
      {formType === "W-8BEN" && (
        <form.AppField name="dateOfBirth">
          {(field) => <field.TextField label="Date of birth" type="date" />}
        </form.AppField>
      )}
    </>
  );
}

function useTaxForm(country: string, onDone: () => void) {
  const submit = useSubmitTaxForm(onDone);
  const form = useAppForm({
    defaultValues: {
      formType: (country === "US" ? "W-9" : "W-8BEN") as Values["formType"],
      legalName: "",
      businessName: "",
      entityType: "",
      country,
      line1: "",
      line2: "",
      city: "",
      region: "",
      postalCode: "",
      addressCountry: country,
      taxId: "",
      dateOfBirth: "",
      signatureName: "",
    } satisfies Values,
    validationLogic: revalidateLogic(),
    validators: { onDynamic: TaxFormValues },
    onSubmit: ({ value }) =>
      submitWith(submit, toInput(TaxFormValues.parse(value))),
  });
  return { form, submit };
}

/**
 * The W-9 or W-8 a promoter signs before managed payouts reach them. The
 * payout service checks it against the form's rules and keeps it
 * encrypted.
 */
export function TaxForm({
  country,
  countries,
  onDone,
}: {
  /** Their payout account's country, the likeliest answer. */
  country: string;
  countries: ReadonlyArray<{ value: string; label: string }>;
  onDone: () => void;
}) {
  const { form, submit } = useTaxForm(country, onDone);
  // What the service found wrong, in words, next to the button it answers.
  const error =
    submit.error &&
    problemsOr(submit.error, "Couldn't save the form. Try again.");
  return (
    <form.AppForm>
      <form.Form className="flex flex-col gap-4">
        <form.AppField name="formType">
          {(field) => <field.SelectField label="Form" options={formTypes} />}
        </form.AppField>
        <form.AppField name="legalName">
          {(field) => (
            <field.TextField label="Legal name" autoComplete="name" />
          )}
        </form.AppField>
        <form.AppField name="businessName">
          {(field) => (
            <field.TextField label="Business name, if different (optional)" />
          )}
        </form.AppField>
        <form.AppField name="country">
          {(field) => (
            <field.SelectField
              label="Country of citizenship or organisation"
              options={countries}
            />
          )}
        </form.AppField>
        <form.Subscribe selector={(state) => state.values.formType}>
          {(formType) => <TypeFields form={form} formType={formType} />}
        </form.Subscribe>
        <form.AppField name="line1">
          {(field) => (
            <field.TextField label="Address" autoComplete="address-line1" />
          )}
        </form.AppField>
        <form.AppField name="line2">
          {(field) => (
            <field.TextField
              label="Address line 2 (optional)"
              autoComplete="address-line2"
            />
          )}
        </form.AppField>
        <div className="grid gap-4 sm:grid-cols-3">
          <form.AppField name="city">
            {(field) => (
              <field.TextField label="City" autoComplete="address-level2" />
            )}
          </form.AppField>
          <form.AppField name="region">
            {(field) => (
              <field.TextField
                label="State or region"
                autoComplete="address-level1"
              />
            )}
          </form.AppField>
          <form.AppField name="postalCode">
            {(field) => (
              <field.TextField label="Postal code" autoComplete="postal-code" />
            )}
          </form.AppField>
        </div>
        <form.AppField name="addressCountry">
          {(field) => (
            <field.SelectField label="Address country" options={countries} />
          )}
        </form.AppField>
        <p className="text-muted-foreground text-sm">
          Under penalties of perjury, I certify that the information on this
          form is true, correct and complete, and that I make the certifications
          printed on the IRS form I chose. Typing my name below is my signature.
        </p>
        <form.AppField name="signatureName">
          {(field) => <field.TextField label="Signature (your full name)" />}
        </form.AppField>
        <FormError error={error} />
        <div className="flex flex-wrap gap-2">
          <form.SubmitButton pendingLabel="Signing…">
            Sign and save
          </form.SubmitButton>
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        </div>
      </form.Form>
    </form.AppForm>
  );
}
