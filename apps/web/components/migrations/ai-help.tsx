"use client";
import type { Schemas } from "@dop/api-client";
import { FormError } from "@/components/form/form-parts";
import { Button } from "@/components/ui/button";
import { AiConnections } from "./ai-connections";
import { AiMappingFields } from "./ai-fields";
import type { ExportKind, UploadedExports } from "./ai-options";
import { useAiProviders } from "./ai-queries";
import { AiSuggestion } from "./ai-suggestion";
import { useAiActions } from "./use-ai-actions";
import { aiSnapshot, useAiAssistant } from "./use-ai-assistant";

type Props = {
  workspaceId: string;
  exports: UploadedExports;
  onApply: (kind: ExportKind, mapping: Record<string, string>) => void;
};
export function MigrationAiHelp(props: Props) {
  const status = useAiProviders(props.workspaceId);
  return (
    <details className="rounded-xl border bg-card p-5">
      <summary className="cursor-pointer font-medium">
        Need help matching columns?
      </summary>
      <p className="my-4 text-muted-foreground text-sm">
        Use your company's Anthropic, OpenAI or OpenRouter account. Only column
        names go to AI; OpenRouter forwards them to a model provider. Your
        provider bills for AI requests.
      </p>
      {status.isPending && <p role="status">Loading connections…</p>}
      {status.isError && (
        <div>
          <FormError error={status.error} />
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              void status.refetch();
            }}
          >
            Retry connections
          </Button>
        </div>
      )}
      {status.data && (
        <AiAssistant
          {...props}
          providers={status.data.providers}
          key={JSON.stringify(props.exports)}
        />
      )}
    </details>
  );
}
function AiAssistant(
  props: Props & { providers: Schemas["MigrationAiProviderStatus"][] },
) {
  const state = useAiAssistant(props);
  const { form, connections, mapping, catalogue } = state;
  const actions = useAiActions(state);
  const busy =
    connections.isPending || mapping.isPending || catalogue.isPending;
  return (
    <div>
      <AiConnections
        providers={props.providers}
        busy={busy}
        onDefault={(provider) => {
          void actions.change(provider, "default");
        }}
        onDisconnect={(provider) => {
          void actions.change(provider, "disconnect");
        }}
      />
      <form.AppForm>
        <AiMappingFields
          form={form}
          providers={props.providers}
          models={state.models}
          busy={busy}
          onModels={() => {
            void actions.load();
          }}
          onSave={() => {
            void actions.save();
          }}
        />
        <p className="my-3 text-muted-foreground text-xs">
          Saved connections are encrypted and shared with this workspace's
          owners and admins. Request-only keys are cleared after mapping
          requests.
        </p>
        <FormError error={actions.error ?? state.notice} />
        <Button
          className="my-3"
          type="button"
          disabled={busy}
          onClick={() => {
            void form.handleSubmit();
          }}
        >
          {mapping.isPending ? "Matching columns…" : "Suggest mapping"}
        </Button>
        <form.Subscribe selector={(s) => aiSnapshot(s.values)}>
          {(snapshot) =>
            state.suggestion?.snapshot === snapshot && (
              <AiSuggestion
                suggestion={state.suggestion}
                onApply={props.onApply}
              />
            )
          }
        </form.Subscribe>
      </form.AppForm>
    </div>
  );
}
