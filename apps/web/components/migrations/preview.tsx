"use client";
import type { Schemas } from "@dop/api-client";
import { useState } from "react";
import { FormError } from "@/components/form/form-parts";
import { Button } from "@/components/ui/button";
import { useMigrationCommit } from "./queries";
export function MigrationPreview({
  workspaceId,
  plan,
}: {
  workspaceId: string;
  plan: {
    data: Schemas["MigrationInput"];
    summary: Schemas["MigrationSummary"];
  };
}) {
  const commit = useMigrationCommit(workspaceId);
  const [confirmed, setConfirmed] = useState(false);
  const { summary } = plan;
  return (
    <section
      className="space-y-4 rounded-xl border p-5"
      aria-label="Import preview"
    >
      <h2 className="font-semibold">Review import</h2>
      <p>
        {summary.promoters} promoters, {summary.customers} customers,{" "}
        {summary.balances} opening balances. {summary.skipped} records already
        imported.
      </p>
      {summary.totals.map((total) => (
        <p key={total.currency}>
          {total.currency}: {total.amount} minor units to add.
        </p>
      ))}
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={confirmed}
          onChange={(event) => setConfirmed(event.target.checked)}
        />
        <span>
          I checked these records, matched the Stripe account and mode, and
          stopped payouts and commission processing in the old platform at the
          cutover time.
        </span>
      </label>
      <FormError error={commit.error} />
      <Button
        type="button"
        disabled={!confirmed || commit.isPending || commit.isSuccess}
        onClick={() => commit.mutate(plan)}
      >
        {commit.isPending ? "Importing…" : "Import records"}
      </Button>
      {commit.isSuccess && (
        <p role="status">
          Batch imported. Compare source counts and balances before completing
          your switch. Existing users can sign in; new promoters can use Forgot
          password to set their password, then verify their email.
        </p>
      )}
    </section>
  );
}
