"use client";

import { CodeBlock } from "@/components/code-block";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

/** A signing secret, shown once after it's made, with a copy button. */
export function SecretOnce({ secret }: { secret: string }) {
  return (
    <Alert>
      <AlertTitle>
        Copy the signing secret now: you won't see it again
      </AlertTitle>
      <AlertDescription className="w-full">
        <div className="mt-2 w-full">
          <CodeBlock code={secret} />
        </div>
      </AlertDescription>
    </Alert>
  );
}
