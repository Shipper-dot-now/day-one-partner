import { createFormHook } from "@tanstack/react-form";
import { fieldContext, formContext } from "./context";
import { SelectField, TextareaField, TextField } from "./fields";
import { Form, SubmitButton } from "./form-parts";

/**
 * The app's form hook: TanStack Form bound to our field components.
 * Validate with a Zod schema under `validators.onDynamic` and
 * `validationLogic: revalidateLogic()`: errors show after the first submit,
 * then update as the user types. `withForm` splits a long form into
 * sections that share one form.
 */
export const { useAppForm, withForm } = createFormHook({
  fieldContext,
  formContext,
  fieldComponents: { TextField, TextareaField, SelectField },
  formComponents: { Form, SubmitButton },
});
