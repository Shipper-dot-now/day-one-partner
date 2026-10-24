"use client";
import type { Schemas } from "@dop/api-client";
import { Button } from "@/components/ui/button";
import type { AiProvider } from "./ai-options";
import { aiProviders } from "./ai-options";
export function AiConnections({
  providers,
  busy,
  onDefault,
  onDisconnect,
}: {
  providers: Schemas["MigrationAiProviderStatus"][];
  busy: boolean;
  onDefault: (provider: AiProvider) => void;
  onDisconnect: (provider: AiProvider) => void;
}) {
  if (!providers.length) return null;
  return (
    <fieldset
      className="mb-5 divide-y rounded-lg border px-3"
      aria-label="Saved AI connections"
    >
      {providers.map((item) => (
        <div
          key={item.provider}
          className="flex items-center justify-between gap-3 py-3"
        >
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="default-ai-provider"
              checked={item.isDefault}
              disabled={busy}
              onChange={() => onDefault(item.provider)}
            />
            {aiProviders.find((p) => p.value === item.provider)?.label}
            {item.isDefault && (
              <span className="rounded bg-muted px-1.5 py-0.5 text-muted-foreground text-xs">
                Default
              </span>
            )}
          </label>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => onDisconnect(item.provider)}
          >
            Disconnect
          </Button>
        </div>
      ))}
    </fieldset>
  );
}
