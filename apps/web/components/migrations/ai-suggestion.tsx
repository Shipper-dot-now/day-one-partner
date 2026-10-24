import { Button } from "@/components/ui/button";
import type { ExportKind } from "./ai-options";
import type { Suggestion } from "./use-ai-assistant";
export function AiSuggestion({
  suggestion,
  onApply,
}: {
  suggestion: Suggestion;
  onApply: (kind: ExportKind, mapping: Record<string, string>) => void;
}) {
  return (
    <div className="space-y-3 rounded-lg bg-muted/40 p-3">
      <p className="text-sm">
        Review these {suggestion.kind} column matches before applying.
      </p>
      <pre className="overflow-auto whitespace-pre-wrap text-xs">
        {JSON.stringify({ [suggestion.kind]: suggestion.mapping }, null, 2)}
      </pre>
      <Button
        type="button"
        variant="outline"
        onClick={() => onApply(suggestion.kind, suggestion.mapping)}
      >
        Apply mapping
      </Button>
    </div>
  );
}
