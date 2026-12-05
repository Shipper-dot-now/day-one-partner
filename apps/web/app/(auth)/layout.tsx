import Image from "next/image";
import type { ReactNode } from "react";
import { Brand } from "@/components/brand";
import { SELF_HOSTED } from "@/lib/self-hosted";
import { type CaseStudy, caseStudies } from "./case-studies";

const W = 280;
const H = 112;
const PAD = { top: 10, bottom: 18, left: 0, right: 8 };

/** Log scale from $1k up to the next power of 10 above the last point. */
function scale(study: CaseStudy) {
  const last = Math.max(...study.points.map((p) => p.mrr));
  const top = Math.ceil(Math.log10(last));
  const span = Math.max(...study.points.map((p) => p.month));
  const x = (month: number) =>
    PAD.left + (month / span) * (W - PAD.left - PAD.right);
  const y = (mrr: number) => {
    const v = Math.log10(Math.max(mrr, 1000));
    return PAD.top + ((top - v) / (top - 3)) * (H - PAD.top - PAD.bottom);
  };
  return { x, y };
}

/** MRR over time: gold band = the months that cost $0 on Day 1 Partner. */
function GrowthChart({ study }: { study: CaseStudy }) {
  const { x, y } = scale(study);
  const tenK = y(10_000);
  const bottom = H - PAD.bottom;
  const line = study.points.map((p) => `${x(p.month)},${y(p.mrr)}`).join(" ");
  const last = study.points.at(-1) ?? { month: 0, mrr: 0 };
  const aff = study.affiliatesMonth === null ? null : x(study.affiliatesMonth);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" aria-hidden>
      <defs>
        <linearGradient id="cs-free" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f2c14e" stopOpacity={0.55} />
          <stop offset="1" stopColor="#f2c14e" stopOpacity={0.1} />
        </linearGradient>
      </defs>
      <rect
        x={0}
        y={tenK}
        width={W}
        height={bottom - tenK}
        fill="url(#cs-free)"
      />
      <line
        x1={0}
        x2={W}
        y1={tenK}
        y2={tenK}
        className="stroke-sun/70"
        strokeDasharray="3 3"
      />
      <text
        x={W - PAD.right}
        y={bottom - 5}
        textAnchor="end"
        className="fill-sun font-medium text-[8px] tracking-[0.12em]"
      >
        $0 ON DAY 1 PARTNER
      </text>
      {aff !== null && (
        <line
          x1={aff}
          x2={aff}
          y1={PAD.top}
          y2={bottom}
          className="stroke-sun"
          strokeWidth={1.5}
        />
      )}
      <polyline
        points={line}
        fill="none"
        className="stroke-auth-panel-foreground"
        strokeWidth={2.5}
        strokeLinejoin="round"
      />
      <circle cx={x(last.month)} cy={y(last.mrr)} r={4} className="fill-sun" />
      <text
        x={0}
        y={H - 3}
        className="fill-auth-panel-foreground/60 text-[9px]"
      >
        {study.from}
      </text>
      <text
        x={W - PAD.right}
        y={H - 3}
        textAnchor="end"
        className="fill-auth-panel-foreground/60 text-[9px]"
      >
        {study.to}
      </text>
    </svg>
  );
}

function CaseStudyCard({
  study,
  hidden,
}: {
  study: CaseStudy;
  hidden?: boolean;
}) {
  return (
    <a
      href={study.href}
      target="_blank"
      rel="noopener noreferrer"
      tabIndex={hidden ? -1 : undefined}
      className="group block rounded-xl bg-auth-panel-foreground/[0.06] p-5 ring-1 ring-auth-panel-foreground/15 transition duration-200 hover:-translate-y-1 hover:bg-auth-panel-foreground/[0.1] hover:shadow-2xl hover:shadow-black/40 hover:ring-sun/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sun"
    >
      <div className="flex items-center justify-between text-auth-panel-foreground/70 text-xs uppercase tracking-wider">
        <span className="flex items-center gap-2.5">
          <Image
            src={study.logo}
            loading="eager"
            unoptimized
            alt=""
            width={28}
            height={28}
            className="size-7 rounded-md"
          />
          <span className="font-medium text-auth-panel-foreground">
            {study.name}
          </span>
        </span>
        <span>Case study</span>
      </div>
      <h2 className="mt-3 text-balance font-serif text-lg leading-snug">
        {study.title}
      </h2>
      <div className="mt-4">
        <GrowthChart study={study} />
      </div>
      <p className="mt-4 font-semibold text-sm text-sun leading-snug">
        {study.free.split(", ")[0]},{" "}
        <span className="whitespace-nowrap">
          {study.free.split(", ").slice(1).join(", ")}
        </span>
      </p>
      <p className="mt-2.5 font-semibold text-2xl text-sun tabular-nums tracking-tight">
        {study.stat}
      </p>
      <p className="mt-1 text-auth-panel-foreground/70 text-xs leading-relaxed">
        {study.statLabel}
      </p>
      <span className="mt-4 inline-flex items-center gap-1 font-medium text-sm group-hover:text-sun">
        Read the case study
        <span
          aria-hidden="true"
          className="transition-transform duration-200 group-hover:translate-x-1"
        >
          &rarr;
        </span>
      </span>
    </a>
  );
}

/** One column of the wall, drawn twice so the loop is seamless. */
function Column({
  studies,
  reverse,
}: {
  studies: CaseStudy[];
  reverse?: boolean;
}) {
  return (
    <div
      className={`cs-wall-col flex flex-col gap-5 ${reverse ? "cs-rev" : ""}`}
    >
      {studies.map((s) => (
        <CaseStudyCard key={s.slug} study={s} />
      ))}
      <div aria-hidden="true" className="flex flex-col gap-5">
        {studies.map((s) => (
          <CaseStudyCard key={`${s.slug}-copy`} study={s} hidden />
        ))}
      </div>
    </div>
  );
}

const wallStyles = `
.cs-wall { mask-image: linear-gradient(180deg, transparent 0, #000 10%, #000 90%, transparent 100%); }
.cs-wall-col { animation: cs-up 70s linear infinite; }
.cs-wall-col.cs-rev { animation-name: cs-down; }
.cs-wall:hover .cs-wall-col { animation-play-state: paused; }
@keyframes cs-up { to { transform: translateY(calc(-50% - 10px)); } }
@keyframes cs-down { from { transform: translateY(calc(-50% - 10px)); } to { transform: translateY(0); } }
@media (prefers-reduced-motion: reduce) { .cs-wall-col { animation: none; } }
`;

/**
 * The hosted service's panel: its pricing and a wall of customer case
 * studies that link to its marketing site.
 */
function HostedPanel() {
  const half = Math.ceil(caseStudies.length / 2);
  const left = caseStudies.slice(0, half);
  const right = caseStudies.slice(half);
  return (
    <>
      <style>{wallStyles}</style>
      <div className="max-w-xl">
        <p className="font-light font-serif text-5xl leading-[1.05] tracking-tight">
          Affiliates from{" "}
          <span className="whitespace-nowrap text-sun">Day 1.</span>
        </p>
        <p className="mt-4 max-w-md text-auth-panel-foreground/70 text-sm leading-relaxed">
          It is free to start, so plant affiliates early and harvest the growth
          later. We only get paid once you can comfortably pay us: $49/mo flat
          after $10k&nbsp;MRR.
        </p>
      </div>
      <div className="cs-wall grid min-h-0 flex-1 grid-cols-2 gap-5 overflow-hidden">
        <Column studies={left} />
        <div className="pt-16">
          <Column studies={right.length ? right : left} reverse />
        </div>
      </div>
    </>
  );
}

/**
 * A self-hosted install's panel: no pricing, no customer names or figures,
 * no links to the hosted service's site.
 */
function SelfHostedPanel() {
  return (
    <div className="max-w-xl">
      <p className="font-light font-serif text-5xl leading-[1.05] tracking-tight">
        Affiliates from{" "}
        <span className="whitespace-nowrap text-sun">Day 1.</span>
      </p>
      <p className="mt-4 max-w-md text-auth-panel-foreground/70 text-sm leading-relaxed">
        Track referrals, work out commissions and pay your affiliates, all on
        this install.
      </p>
    </div>
  );
}

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-svh lg:grid-cols-[1fr_1.1fr]">
      <div className="flex flex-col gap-4 p-6 md:p-10">
        <Brand />
        <div className="flex flex-1 items-center justify-center">
          <div className="w-full max-w-sm">{children}</div>
        </div>
      </div>
      <div className="hidden h-svh flex-col gap-8 overflow-hidden bg-auth-panel px-12 pt-14 text-auth-panel-foreground lg:sticky lg:top-0 lg:flex">
        {SELF_HOSTED ? <SelfHostedPanel /> : <HostedPanel />}
      </div>
    </div>
  );
}
