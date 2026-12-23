"use client";
import { cn } from "cn";
import type { Ref } from "react";
import { SELF_HOSTED } from "@/lib/self-hosted";
import { KillList } from "./kill-list";
import {
  monthlySaving,
  ourMonthlyPrice,
  type Source,
  sources,
  usd,
  usdFrom,
} from "./sources";
import { useMoneySequence } from "./use-money-sequence";

/**
 * The money moment on step 2. "Hey! This one's for you!" hands over the first
 * real bill, then each of the old platform's next 12 charges is crossed off
 * and its bill lands in "Back in your pocket". The bill matches what we give
 * back each month: over the free limit that is their price minus ours.
 */
export function MoneyBack({
  source,
  overLimit,
}: {
  source: Source;
  overLimit: boolean;
}) {
  const info = sources[source];
  const perMonth = monthlySaving(source, overLimit);
  const bill = perMonth >= 75 ? "/bills/bill-100.jpg" : "/bills/bill-50.jpg";
  const tag = `✓ ${usdFrom(perMonth)}`;
  const { refs, crossed, landed, showHey } = useMoneySequence({
    active: perMonth > 0,
    bill,
    tag,
  });
  const total = perMonth * landed;
  return (
    <div
      ref={refs.card}
      className="@container relative flex flex-col gap-4 overflow-hidden rounded-xl bg-[color-mix(in_oklch,var(--sun),var(--card)_80%)] p-5"
    >
      <span className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
        Your {info.name} bill, given back
      </span>
      <p className="font-serif text-lg leading-snug">
        You&apos;re paying {info.name} {usdFrom(info.monthlyFrom)} a month.{" "}
        {overLimit
          ? `Here it's $${ourMonthlyPrice} today.`
          : `Over 1 year, that's ${usdFrom(info.monthlyFrom * 12)}. Here it's $0.`}
      </p>
      <div
        className="grid grid-cols-1 items-center gap-x-4 gap-y-3 rounded-xl border-2 border-dashed border-sun bg-card px-5 py-4 @sm:grid-cols-[minmax(0,1fr)_auto]"
        role="status"
        aria-live="polite"
      >
        <div>
          <div className="text-sm text-muted-foreground">
            Back in your pocket
          </div>
          {/* Beside the bills (a wide card) the amount is smaller, so it never
              runs under them; a narrow card puts the bills below instead. */}
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-serif text-5xl tabular-nums tracking-tight @sm:text-4xl @lg:text-5xl">
            <span className="flex items-center gap-2.5 whitespace-nowrap">
              <span
                aria-hidden="true"
                className={cn(
                  "grid size-7.5 shrink-0 place-items-center rounded-full bg-primary font-sans text-base font-bold leading-none text-primary-foreground transition-transform duration-300",
                  landed > 0 ? "scale-100" : "scale-0",
                )}
              >
                ✓
              </span>
              {landed === 12 ? usdFrom(total) : usd(total)}
            </span>
            <span className="font-sans text-base text-muted-foreground">
              a year
            </span>
          </div>
          <p className="mt-1 max-w-72 text-sm text-muted-foreground">
            <Why source={source} overLimit={overLimit} perMonth={perMonth} />
          </p>
        </div>
        <BillStack ref={refs.stack} bill={bill} count={landed} />
      </div>
      <KillList
        sourceName={info.name}
        price={usdFrom(info.monthlyFrom)}
        crossed={crossed}
        tiles={refs.tiles}
      />
      {showHey && (
        <HeyBill
          ref={refs.hey}
          bill={bill}
          tag={tag}
          note={
            overLimit
              ? `${usdFrom(perMonth)} of your ${info.name} money, month 1`
              : `Your ${info.name} money for month 1`
          }
        />
      )}
    </div>
  );
}

function BillStack({
  ref,
  bill,
  count,
}: {
  ref: Ref<HTMLDivElement>;
  bill: string;
  count: number;
}) {
  return (
    <div
      ref={ref}
      aria-hidden="true"
      className="relative mt-3 ml-2 aspect-[960/409] w-36 shrink-0 @sm:mt-0 @sm:ml-0"
    >
      {Array.from({ length: count }, (_, i) => (
        // biome-ignore lint/performance/noImgElement: stacked static bills
        <img
          // biome-ignore lint/suspicious/noArrayIndexKey: a fixed stack
          key={i}
          src={bill}
          alt=""
          className="absolute inset-0 size-full rounded-[3px] shadow-sm"
          style={{
            transform: `translate(${((i * 53) % 15) - 7}px, ${-Math.min(i, 11) * 1.5}px) rotate(${((i * 37) % 11) - 5}deg)`,
          }}
        />
      ))}
    </div>
  );
}

function HeyBill({
  ref,
  bill,
  tag,
  note,
}: {
  ref: Ref<HTMLDivElement>;
  bill: string;
  tag: string;
  note: string;
}) {
  return (
    <div
      ref={ref}
      className="pointer-events-none absolute top-[46%] left-1/2 z-10 aspect-[960/409] w-[min(21rem,84%)] -translate-x-1/2 -translate-y-1/2 animate-in fade-in zoom-in-75 duration-500"
    >
      <div className="absolute bottom-[calc(100%+0.9rem)] left-1/2 -translate-x-1/2 rounded-2xl bg-foreground px-4 py-2 text-lg font-semibold whitespace-nowrap text-background shadow-lg">
        Hey! This one&apos;s for you!
        <small className="block text-xs font-normal opacity-75">{note}</small>
        <i className="absolute -bottom-1.5 left-1/2 size-3.5 -translate-x-1/2 rotate-45 rounded-xs bg-foreground" />
      </div>
      {/* biome-ignore lint/performance/noImgElement: one static bill */}
      <img
        src={bill}
        alt=""
        className="block size-full rounded-[4px] shadow-2xl"
      />
      <span className="absolute -top-4 -right-3.5 rounded-full bg-primary px-3 py-1 text-sm font-semibold text-primary-foreground shadow">
        {tag}
      </span>
    </div>
  );
}

function Why({
  source,
  overLimit,
  perMonth,
}: {
  source: Source;
  overLimit: boolean;
  perMonth: number;
}) {
  const info = sources[source];
  if (SELF_HOSTED) return <>$0: it runs on your own server.</>;
  if (!overLimit) return <>$0 until you make $10k/mo.</>;
  if (perMonth > 0)
    return (
      <>
        You pay ${ourMonthlyPrice}/mo instead of {usdFrom(info.monthlyFrom)}.
        Our price may change.
      </>
    );
  return (
    <>
      Same as {info.name}&apos;s entry plan, and your first $10k of affiliate
      revenue, or 30 days, is on us.
    </>
  );
}
