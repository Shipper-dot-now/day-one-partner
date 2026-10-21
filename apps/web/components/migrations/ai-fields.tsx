"use client";
import type { Schemas } from "@dop/api-client";
import { type KeyboardEvent, useId } from "react";
import { withForm } from "@/components/form/use-app-form";
import { Button } from "@/components/ui/button";
import { aiProviders, exportKinds } from "./ai-options";
import { aiInitialValues } from "./ai-values";

export const AiMappingFields = withForm({
  defaultValues: aiInitialValues,
  props: {
    providers: [] as Schemas["MigrationAiProviderStatus"][],
    models: [] as Schemas["MigrationAiModelList"]["models"],
    busy: false,
    onModels: () => {},
    onSave: () => {},
  },
  render: function Fields({ form, providers, models, busy, onModels, onSave }) {
    const listId = useId();
    function submitOnEnter(event: KeyboardEvent<HTMLInputElement>) {
      if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
      event.preventDefault();
      void form.handleSubmit();
    }
    return (
      <div className="space-y-4">
        <form.AppField name="provider">
          {(field) => (
            <field.SelectField label="AI provider" options={aiProviders} />
          )}
        </form.AppField>
        <form.Subscribe selector={(state) => state.values.provider}>
          {(provider) => {
            const saved = providers.some((item) => item.provider === provider);
            const details =
              aiProviders.find((item) => item.value === provider) ??
              aiProviders[0];
            return (
              <>
                <form.AppField name="keySource">
                  {(field) => (
                    <field.SelectField
                      label="Key to use"
                      options={[
                        {
                          value: "request",
                          label: "Key for this request only",
                        },
                        ...(saved
                          ? [
                              {
                                value: "saved",
                                label: `Saved ${details.label} connection`,
                              },
                            ]
                          : []),
                      ]}
                    />
                  )}
                </form.AppField>
                <form.Subscribe selector={(state) => state.values.keySource}>
                  {(source) =>
                    source === "request" && (
                      <div className="space-y-2">
                        <form.AppField name="apiKey">
                          {(field) => (
                            <field.TextField
                              label="AI provider API key"
                              type="password"
                              autoComplete="off"
                              onKeyDown={submitOnEnter}
                              placeholder={details.placeholder}
                              description="Used for this request only unless you choose Save connection."
                            />
                          )}
                        </form.AppField>
                        <a
                          className="text-primary text-xs underline underline-offset-4"
                          href={details.url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Get a {details.label} API key
                        </a>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={busy}
                          onClick={onSave}
                        >
                          Save connection
                        </Button>
                      </div>
                    )
                  }
                </form.Subscribe>
              </>
            );
          }}
        </form.Subscribe>
        <div className="flex items-end gap-2">
          <form.AppField name="model">
            {(field) => (
              <field.TextField
                label="Model ID"
                list={listId}
                onKeyDown={submitOnEnter}
                className="min-w-0 flex-1"
                placeholder="Load models or enter an ID"
              />
            )}
          </form.AppField>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={onModels}
          >
            Load models
          </Button>
        </div>
        <datalist id={listId}>
          {models.map((model) => (
            <option key={model.id} value={model.id}>
              {model.name}
            </option>
          ))}
        </datalist>
        <p className="text-muted-foreground text-xs">
          Model availability and billing depend on your provider. OpenRouter
          models need structured output support.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <form.AppField name="kind">
            {(field) => (
              <field.SelectField label="Export type" options={exportKinds} />
            )}
          </form.AppField>
          <form.AppField name="headers">
            {(field) => (
              <field.TextField
                label="Column names separated by |"
                onKeyDown={submitOnEnter}
                description="Filled from your uploaded file. Only headers go to AI."
              />
            )}
          </form.AppField>
        </div>
      </div>
    );
  },
});
