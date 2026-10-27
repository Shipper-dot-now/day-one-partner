"use client";
import { dataOrThrow, type Schemas } from "@dop/api-client";
import { useMutation } from "@tanstack/react-query";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { explain } from "./queries";

function csvCell(value: string | null) {
  const text = value ?? "";
  const escaped = /^[=+@\-\t\r]/.test(text) ? `'${text}` : text;
  return `"${escaped.replaceAll('"', '""')}"`;
}
function issueRow(customer: Schemas["ImportedCustomer"]) {
  const profile = customer.profile;
  return [
    customer.id,
    customer.source,
    customer.sourceAccount,
    profile.id,
    profile.uid,
    profile.email,
    profile.promoterId,
    profile.promoterEmail,
    profile.campaign,
    customer.stripeCustomerId,
    customer.activationStatus,
    customer.issues.join(" | "),
  ]
    .map(csvCell)
    .join(",");
}
async function downloadIssues(workspaceId: string) {
  const lines = [
    "customer_id,source,source_account,source_referral_id,application_uid,email,source_promoter_id,source_promoter_email,source_campaign,verified_stripe_customer_id,activation_status,issues\r\n",
  ];
  let cursor: string | null = null;
  do {
    const page: Schemas["ImportedCustomerList"] = await explain(
      dataOrThrow(
        api.GET("/v1/workspaces/{workspaceId}/migrations/customers", {
          params: { path: { workspaceId }, query: cursor ? { cursor } : {} },
        }),
      ),
    );
    for (const customer of page.customers)
      if (customer.issues.length || customer.activationStatus === "failed")
        lines.push(`${issueRow(customer)}\r\n`);
    cursor = page.nextCursor;
  } while (cursor);
  const url = URL.createObjectURL(
    new Blob(lines, { type: "text/csv;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "customer-import-issues.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
export function CustomerIssuesDownload({
  workspaceId,
}: {
  workspaceId: string;
}) {
  const mutation = useMutation({
    mutationFn: () => downloadIssues(workspaceId),
  });
  return (
    <div className="space-y-2">
      <Button
        type="button"
        variant="outline"
        disabled={mutation.isPending}
        onClick={() => {
          void submitWith(mutation, undefined);
        }}
      >
        {mutation.isPending
          ? "Preparing issue report…"
          : "Download customer issues"}
      </Button>
      <FormError error={mutation.error} />
    </div>
  );
}
