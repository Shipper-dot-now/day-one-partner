"use client";
import { dataOrThrow } from "@dop/api-client";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { ReleaseBalance } from "./release-balance";
import { ReverseBalance } from "./reverse-balance";
export function MigrationHistory({ workspaceId }: { workspaceId: string }) {
  const history = useQuery({
    queryKey: ["migration-history", workspaceId],
    queryFn: ({ signal }) =>
      dataOrThrow(
        api.GET("/v1/workspaces/{workspaceId}/migrations", {
          params: { path: { workspaceId } },
          signal,
        }),
      ),
  });
  if (history.isError)
    return (
      <p role="alert">
        Could not load import history. Reload this page to try again.
      </p>
    );
  if (
    !history.data ||
    (!history.data.runs.length && !history.data.balances.length)
  )
    return null;
  return (
    <section className="mt-8 max-w-3xl space-y-4 border-t pt-6">
      <h2 className="font-semibold">Import history</h2>
      <p className="text-muted-foreground text-sm">
        Showing the latest 50 imports and up to 500 balances and link
        destinations.
      </p>
      {history.data.runs.map((run) => (
        <p key={run.id} className="text-sm">
          {run.source} · {new Date(run.createdAt).toLocaleString()}
        </p>
      ))}
      <details>
        <summary className="cursor-pointer">Legacy link destinations</summary>
        <p className="my-3 text-sm">
          Links using ?via=, ?ref=, ?fpr= or ?deal= keep their codes. For short
          links, configure redirects on domains you control before cancelling
          the old service. Recognized company-site links keep their landing page
          and query parameters. Short-link fallbacks use the program's website;
          check each destination.
        </p>
        <pre className="max-h-80 overflow-auto whitespace-pre-wrap text-xs">
          {JSON.stringify(history.data.links, null, 2)}
        </pre>
      </details>
      <details>
        <summary className="cursor-pointer">
          Opening balance corrections
        </summary>
        <p className="my-3 text-sm">
          Reverse a mistaken opening balance with a new entry. Original records
          and earned commissions stay in place. This does not recover money
          already paid elsewhere.
        </p>
        {history.data.balances.map((balance) => (
          <div className="my-3 rounded-lg border p-4" key={balance.recordId}>
            <p className="text-muted-foreground text-sm">
              {balance.livemode ? "Live" : "Test"} · {balance.source} ·{" "}
              {balance.sourceAccount}
            </p>
            <p>
              {balance.externalId}: {balance.amount} {balance.currency} minor
              units{balance.held ? " · Held for review" : ""}
            </p>
            {balance.reversed ? (
              <p>Reversed</p>
            ) : (
              <>
                {balance.held && (
                  <ReleaseBalance
                    workspaceId={workspaceId}
                    recordId={balance.recordId}
                  />
                )}
                <ReverseBalance
                  workspaceId={workspaceId}
                  recordId={balance.recordId}
                />
              </>
            )}
          </div>
        ))}
      </details>
    </section>
  );
}
