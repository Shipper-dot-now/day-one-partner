import type { Schemas } from "@dop/api-client";
import { buttonVariants } from "@/components/ui/button";
import { SELF_HOSTED } from "@/lib/self-hosted";
import styles from "./receipt.module.css";
import { ourMonthlyPrice, sources, usd, usdFrom } from "./sources";

type Connector = Schemas["MigrationConnectorStatus"];

const freePrice = SELF_HOSTED ? "$0, on your own server" : "$0 until $10k/mo";

/** The shareable switch receipt, printed out of a slot when step 4 opens. */
export function SwitchReceipt({
  connector,
  overLimit,
  year,
}: {
  connector: Connector;
  overLimit: boolean;
  year: number;
}) {
  const info = sources[connector.source];
  const share = `Imported our affiliate data from ${info.name} into Day One Partner. Estimated savings: ${usdFrom(year)} a year.`;
  const today = new Date().toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  return (
    <div className={styles.printer}>
      <div className={styles.slot} aria-hidden="true" />
      <div className={styles.paper}>
        <div
          className={`${styles.receipt} flex flex-col gap-3.5 px-5.5 pt-6 pb-5`}
        >
          <div className="flex items-center justify-between gap-3 border-b border-dashed pb-2.5 font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
            <span>Switch receipt</span>
            <span>{today}</span>
          </div>
          <p className="font-serif text-3xl leading-tight tracking-tight">
            Estimated savings:{" "}
            <span className="text-primary">{usdFrom(year)}</span> a year.
          </p>
          <dl className="text-sm tabular-nums [&>div]:flex [&>div]:justify-between [&>div]:gap-3 [&>div]:border-b [&>div]:border-dashed [&>div]:py-2 [&_dt]:text-muted-foreground">
            <div>
              <dt>{info.name}, 1 year</dt>
              <dd className="text-destructive line-through">
                {usdFrom(info.monthlyFrom * 12)}
              </dd>
            </div>
            <div>
              <dt>Day One Partner</dt>
              <dd>{overLimit ? usd(ourMonthlyPrice * 12) : freePrice}</dd>
            </div>
            <div>
              <dt>Imported</dt>
              <dd>
                {affiliateCount(connector.counts)} affiliates ·{" "}
                {connector.counts.importedCustomers.toLocaleString()} referrals
              </dd>
            </div>
            <div className="border-b-0! text-base font-bold">
              <dt className="text-foreground!">Back with you</dt>
              <dd className="text-primary">{usdFrom(year)} a year</dd>
            </div>
          </dl>
          {overLimit && (
            <p className="text-xs text-muted-foreground">
              Our price above $10k/mo is ${ourMonthlyPrice} today and may
              change.
            </p>
          )}
          <div className="flex items-center justify-between gap-3 border-t border-dashed pt-3 font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
            <span>Thanks for switching</span>
            <i className={styles.barcode} aria-hidden="true" />
          </div>
        </div>
      </div>
      <a
        className={`${buttonVariants({ size: "lg" })} mt-1.5 self-start`}
        href={`https://x.com/intent/post?text=${encodeURIComponent(share)}`}
        target="_blank"
        rel="noreferrer"
      >
        Share on X
      </a>
    </div>
  );
}

/** "999 of 1,000" while some affiliates are still held back for review. */
function affiliateCount(counts: Connector["counts"]) {
  const imported = counts.importedPromoters ?? 0;
  return imported < counts.promoters
    ? `${imported.toLocaleString()} of ${counts.promoters.toLocaleString()}`
    : imported.toLocaleString();
}
