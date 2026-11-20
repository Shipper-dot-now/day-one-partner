"use client";
import { ChevronDownIcon } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { agentInstructions } from "../connector-agent";
import { AgentLogos } from "./agents";
import { KeyWay } from "./key-way";
import { isSource, type Source, sourceIds, sources } from "./sources";

/**
 * Step 1. The platform comes from the site's "Transfer from …" button
 * (`?from=tolt`) or onboarding (`?source=tolt`), and stays changeable in the title.
 * Two ways side by side, the agent first.
 */
export function SwitchStart({ workspaceId }: { workspaceId: string }) {
  const params = useSearchParams();
  const from = params.get("from") ?? params.get("source");
  const [source, setSource] = useState<Source>(
    isSource(from) ? from : "rewardful",
  );
  return (
    <section className="space-y-5" aria-labelledby="switch-start-title">
      <div>
        <h2
          id="switch-start-title"
          className="text-2xl font-semibold tracking-tight"
        >
          Moving from <SourcePicker value={source} onChange={setSource} /> to
          Day One Partner
        </h2>
        <p className="mt-1 text-muted-foreground">
          Connect your current platform. Review the records and supported terms
          before switching.
        </p>
      </div>
      <div className="grid items-stretch gap-4 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        <AgentWay workspaceId={workspaceId} />
        <span
          className="grid place-items-center font-mono text-xs uppercase tracking-widest text-muted-foreground"
          aria-hidden="true"
        >
          or
        </span>
        <div className="flex flex-col gap-3 rounded-xl border bg-card p-5">
          <Tag muted>API connection</Tag>
          <h3 className="text-lg font-semibold">
            Paste your {sources[source].name} {sources[source].keyLabel}
          </h3>
          <KeyWay key={source} workspaceId={workspaceId} source={source} />
        </div>
      </div>
      <p className="text-sm text-muted-foreground">
        Read only: nothing in {sources[source].name} is changed or deleted. It
        keeps running until you turn it off yourself after the switch.
      </p>
    </section>
  );
}

function SourcePicker({
  value,
  onChange,
}: {
  value: Source;
  onChange: (source: Source) => void;
}) {
  return (
    <span className="relative inline-flex align-baseline">
      <select
        aria-label="Your current platform"
        value={value}
        onChange={(event) => onChange(event.target.value as Source)}
        className="cursor-pointer appearance-none rounded-lg bg-accent py-0.5 pr-8 pl-2 font-semibold text-primary"
      >
        {sourceIds.map((id) => (
          <option key={id} value={id}>
            {sources[id].name}
          </option>
        ))}
      </select>
      <ChevronDownIcon
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-2 size-4 -translate-y-1/2 text-primary"
      />
    </span>
  );
}

function AgentWay({ workspaceId }: { workspaceId: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  async function copy() {
    try {
      await navigator.clipboard.writeText(agentInstructions);
      setState("copied");
    } catch {
      setState("failed");
    }
  }
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-primary bg-card p-5 ring-3 ring-accent">
      <Tag>Fastest</Tag>
      <h3 className="text-lg font-semibold">Let your AI agent do it</h3>
      <AgentLogos />
      <p className="text-sm text-muted-foreground">
        Give your agent the migration instructions. Once you&apos;ve{" "}
        <Link
          href={`/workspaces/${workspaceId}/agents`}
          className="underline underline-offset-2"
        >
          connected it
        </Link>
        , it can review your program, import it and update tracking in your app.
      </p>
      <div className="mt-auto flex flex-wrap items-center gap-3">
        <Button
          type="button"
          size="lg"
          onClick={() => {
            void copy();
          }}
        >
          Copy message for my agent
        </Button>
        <span className="text-sm text-primary" role="status">
          {state === "copied"
            ? "Copied. This page follows along once your agent connects."
            : null}
        </span>
      </div>
      {state === "failed" && (
        <textarea
          className="min-h-32 w-full rounded-lg border p-3 text-sm"
          aria-label="Message for your agent"
          readOnly
          value={agentInstructions}
        />
      )}
    </div>
  );
}

function Tag({ children, muted }: { children: string; muted?: boolean }) {
  return (
    <span
      className={
        muted
          ? "self-start rounded-full bg-muted px-2 py-1 font-mono text-[11px] uppercase tracking-wider text-muted-foreground"
          : "self-start rounded-full bg-accent px-2 py-1 font-mono text-[11px] uppercase tracking-wider text-accent-foreground"
      }
    >
      {children}
    </span>
  );
}
