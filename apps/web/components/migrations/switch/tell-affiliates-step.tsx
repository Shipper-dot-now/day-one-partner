"use client";
import type { Schemas } from "@dop/api-client";
import { useState } from "react";
import { FormError } from "@/components/form/form-parts";
import { Button } from "@/components/ui/button";
import { useWorkspace } from "@/components/workspace/queries";
import { useConnectorTellAffiliates } from "../connector-queries";
import { Step } from "./switch-step";

const people = (count: number) =>
  `${count.toLocaleString()} ${count === 1 ? "affiliate" : "affiliates"}`;

/** Step 3: email the affiliates the import brought in where they are now. */
export function TellAffiliatesStep({
  workspaceId,
  connector,
}: {
  workspaceId: string;
  connector: Schemas["MigrationConnectorStatus"];
}) {
  const tell = useConnectorTellAffiliates(workspaceId, connector.id);
  const company = useWorkspace(workspaceId).data?.name ?? "Your company";
  const [confirming, setConfirming] = useState(false);
  const told = connector.affiliatesToldAt;
  const count = connector.affiliatesToTell;
  if (!told && count === 0) return null;
  return (
    <Step n={3} done={Boolean(told)} title="Tell your affiliates">
      {told ? (
        <p>
          Your affiliates were emailed their new dashboard link on{" "}
          {new Date(told).toLocaleDateString()}.
        </p>
      ) : (
        <>
          <p>
            Email the {people(count)} you brought across that your program has
            moved. Each gets one email, from {company}:
          </p>
          <blockquote className="mt-2 space-y-1 border-l-2 pl-3">
            <p className="font-medium text-foreground">
              {company}'s affiliate program has moved
            </p>
            <p>
              {company} now runs its affiliate program on Day One Partner. Your
              referral links keep working as they are, and you keep earning on
              the customers you've already referred.
            </p>
            <p>
              Open your dashboard: sign in with this email address to see your
              links, earnings and payouts.
            </p>
          </blockquote>
          <FormError error={tell.error} />
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            {confirming ? (
              <>
                <Button
                  type="button"
                  disabled={tell.isPending}
                  onClick={() => tell.mutate()}
                >
                  {tell.isPending ? "Sending…" : `Send to ${people(count)}`}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={tell.isPending}
                  onClick={() => setConfirming(false)}
                >
                  Cancel
                </Button>
                <span>It goes out once and can't be unsent.</span>
              </>
            ) : (
              <Button
                type="button"
                variant="outline"
                onClick={() => setConfirming(true)}
              >
                Email {people(count)}
              </Button>
            )}
          </div>
        </>
      )}
    </Step>
  );
}
