"use client";

import { revalidateLogic } from "@tanstack/react-form";
import { z } from "zod";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import {
  assignmentError,
  type PromotionScope,
  useAssignPromotionCode,
} from "./promotion-code-queries";

const schema = z.object({
  promotionCodeId: z
    .string()
    .regex(
      /^promo_[A-Za-z0-9]+$/,
      "Enter the promotion code ID from Stripe, starting with promo_.",
    )
    .max(255),
});

export function PromotionCodeForm({ scope }: { scope: PromotionScope }) {
  const assign = useAssignPromotionCode(scope);
  const form = useAppForm({
    defaultValues: { promotionCodeId: "" },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: schema },
    onSubmit: ({ value }) => submitWith(assign, value),
  });
  return (
    <form.AppForm>
      <form.Form className="space-y-3">
        <form.AppField name="promotionCodeId">
          {(field) => (
            <field.TextField
              label="Stripe promotion code ID"
              placeholder="promo_..."
              description="Open an existing promotion code in Stripe and copy its ID. The customer-facing discount text is different."
            />
          )}
        </form.AppField>
        <FormError error={assignmentError(assign.error)} />
        <form.SubmitButton size="sm" pendingLabel="Assigning…">
          Assign code
        </form.SubmitButton>
      </form.Form>
    </form.AppForm>
  );
}
