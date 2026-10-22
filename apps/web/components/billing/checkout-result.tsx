"use client";

import { CheckCircle2Icon } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

/** Thanks the owner on their way back from subscribing in Stripe. */
export function CheckoutResult() {
  const params = useSearchParams();
  if (params.get("checkout") !== "done") return null;
  return (
    <Alert>
      <CheckCircle2Icon />
      <AlertTitle>Thanks for subscribing</AlertTitle>
      <AlertDescription>
        Stripe is confirming your subscription; it shows here within a minute.
      </AlertDescription>
    </Alert>
  );
}
