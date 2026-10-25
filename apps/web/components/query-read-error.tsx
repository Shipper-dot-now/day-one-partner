import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

/** A failed read with no data to display. Keep retry local to the panel. */
export function QueryReadError({
  subject,
  retry,
  hint = "Try again. If this keeps happening, check with a workspace admin.",
}: {
  subject: string;
  retry: () => void;
  hint?: string;
}) {
  return (
    <Alert variant="destructive">
      <AlertTitle>Couldn&apos;t load {subject}</AlertTitle>
      <AlertDescription>
        <p>{hint}</p>
        <Button variant="outline" onClick={retry}>
          Try again
        </Button>
      </AlertDescription>
    </Alert>
  );
}
