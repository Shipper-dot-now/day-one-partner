"use client";
import { cn } from "cn";
import { useEffect, useState } from "react";
import {
  monthlySaving,
  ourMonthlyPrice,
  type Source,
  sources,
  usd,
  usdFrom,
} from "./sources";

const months = Array.from({ length: 12 }, (_, i) => i + 1);

/**
 * The money moment: 12 monthly charges from the old platform turn into notes
 * and drop into "Estimated savings", which counts up to a year's saving.
 * Plays once on mount; with reduced motion it shows the total straight away.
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
  const returned = useCountUp(perMonth > 0 ? 12 : 0);
  const total = perMonth * returned;
  return (
    <div className="flex flex-col gap-4 rounded-xl bg-[color-mix(in_oklch,var(--sun),var(--card)_80%)] p-5">
      <span className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
        Compare your {info.name} plan
      </span>
      <p className="font-serif text-lg leading-snug">
        {info.name} starts at {usdFrom(info.monthlyFrom)} a month.{" "}
        {overLimit
          ? `This comparison assumes $${ourMonthlyPrice}/mo here above the free limit.`
          : `Over 1 year, that's ${usdFrom(info.monthlyFrom * 12)}. This comparison assumes $0 here while below the free limit.`}
      </p>
      <div
        className="flex flex-wrap items-end justify-between gap-3 rounded-xl border-2 border-dashed border-sun bg-card px-5 py-4"
        role="status"
        aria-live="polite"
      >
        <div>
          <div className="text-sm text-muted-foreground">Estimated savings</div>
          <div className="font-serif text-5xl tabular-nums tracking-tight lg:text-6xl">
            {returned === 12 ? usdFrom(total) : usd(total)}{" "}
            <span className="font-sans text-base text-muted-foreground">
              a year
            </span>
          </div>
        </div>
        <p className="max-w-56 text-sm text-muted-foreground">
          <Why source={source} overLimit={overLimit} perMonth={perMonth} />
        </p>
      </div>
      <p className="text-xs text-muted-foreground">
        Based on monthly list pricing. Your bill, discounts and usage may
        differ.
      </p>
      <ol
        className="grid grid-cols-4 gap-1.5 sm:grid-cols-6"
        aria-hidden="true"
      >
        {months.map((month) => (
          <li
            key={month}
            className={cn(
              "flex h-10 flex-col justify-center rounded-md border bg-card px-2 text-[11px] leading-tight transition-all duration-500",
              month <= returned &&
                "translate-y-6 -rotate-6 scale-90 border-transparent bg-chart-1 text-primary-foreground opacity-0",
            )}
          >
            <span className="font-mono text-[10px] uppercase opacity-70">
              Month {month}
            </span>
            <b className="tabular-nums">{usdFrom(info.monthlyFrom)}</b>
          </li>
        ))}
      </ol>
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
  if (!overLimit) return <>$0 until you make $10k/mo.</>;
  if (perMonth > 0)
    return (
      <>
        ${ourMonthlyPrice}/mo instead of {usdFrom(info.monthlyFrom)}. Our price
        may change.
      </>
    );
  return (
    <>
      No estimated fee saving above the free limit on this comparison. Check
      your current plan and discounts.
    </>
  );
}

/** Counts 0 → target, one step every 420ms, or jumps there with reduced motion. */
function useCountUp(target: number) {
  const [value, setValue] = useState(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setValue(target);
      return;
    }
    setValue(0);
    const timer = setInterval(() => {
      setValue((current) => {
        if (current >= target) clearInterval(timer);
        return Math.min(current + 1, target);
      });
    }, 420);
    return () => clearInterval(timer);
  }, [target]);
  return value;
}
