"use client";
import { withForm } from "@/components/form/use-app-form";
export const aiInitialValues = {
  provider: "anthropic" as "anthropic" | "openai" | "openrouter",
  apiKey: "",
  model: "",
  kind: "promoters" as "promoters" | "customers" | "balances",
  headers: "",
};
export const AiMappingFields = withForm({
  defaultValues: aiInitialValues,
  render: function MappingFields({ form }) {
    return (
      <>
        <form.AppField name="provider">
          {(field) => (
            <field.SelectField
              label="AI provider"
              options={[
                { value: "anthropic", label: "Anthropic" },
                { value: "openai", label: "OpenAI" },
                { value: "openrouter", label: "OpenRouter" },
              ]}
            />
          )}
        </form.AppField>
        <form.AppField name="apiKey">
          {(field) => (
            <field.TextField
              label="AI provider API key"
              type="password"
              autoComplete="off"
            />
          )}
        </form.AppField>
        <form.AppField name="model">
          {(field) => (
            <field.TextField
              label="Model ID"
              description="Choose a model your company key can use. OpenRouter requires provider/model format and structured output support."
            />
          )}
        </form.AppField>
        <form.AppField name="kind">
          {(field) => (
            <field.SelectField
              label="Export type"
              options={[
                { value: "promoters", label: "Promoters" },
                { value: "customers", label: "Customers" },
                { value: "balances", label: "Balances" },
              ]}
            />
          )}
        </form.AppField>
        <form.AppField name="headers">
          {(field) => (
            <field.TextField
              label="Column names separated by |"
              description="Enter column names only. Leave out customer and promoter data."
            />
          )}
        </form.AppField>
      </>
    );
  },
});
