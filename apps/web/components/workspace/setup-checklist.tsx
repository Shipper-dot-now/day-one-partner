"use client";

import {
  CheckIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  RefreshCwIcon,
} from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { type SetupStep, type StepProblem, useSetupSteps } from "./setup-steps";

/** What the live check found wrong with a step, under its description. */
function Problem({ problem }: { problem: StepProblem }) {
  return (
    <span
      className={cn(
        "flex items-start gap-1.5 pt-1 text-sm",
        problem.status === "fail" ? "text-destructive" : "text-amber-600",
      )}
    >
      <CircleAlertIcon className="mt-0.5 size-4 shrink-0" />
      <span>
        {problem.title}. {problem.detail}
      </span>
    </span>
  );
}

function StepRow({
  step,
  number,
  onSkip,
  onUndo,
}: {
  step: SetupStep;
  number: number;
  onSkip: () => void;
  onUndo: () => void;
}) {
  const settled = step.done || step.skipped;
  return (
    <li className="flex items-center gap-2 pr-2">
      <Link
        href={step.href}
        className="group flex min-w-0 flex-1 items-center gap-4 rounded-lg p-4 transition-colors hover:bg-muted/60"
      >
        <span
          className={cn(
            "flex size-9 shrink-0 items-center justify-center rounded-full font-semibold text-sm tabular-nums",
            step.done && step.problems.length === 0
              ? "bg-primary text-primary-foreground"
              : "bg-muted text-foreground",
          )}
        >
          {step.done ? <CheckIcon className="size-4" /> : number}
        </span>
        <span className="min-w-0 flex-1 space-y-0.5">
          <span
            className={cn(
              "block font-medium",
              settled && "text-muted-foreground",
              step.done && "line-through",
            )}
          >
            {step.title}
          </span>
          <span className="block text-muted-foreground text-sm">
            {step.description}
          </span>
          {step.problems.map((problem) => (
            <Problem key={problem.id} problem={problem} />
          ))}
        </span>
        {step.skipped && <Badge variant="secondary">Skipped</Badge>}
        <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
      </Link>
      {!step.done &&
        (step.skipped ? (
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Undo skipping ${step.title}`}
            onClick={onUndo}
          >
            Undo
          </Button>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Skip ${step.title}`}
            onClick={onSkip}
          >
            Skip
          </Button>
        ))}
    </li>
  );
}

/**
 * Sign-up to first tracked sale, and a card for later, in steps people can
 * skip. Each step also shows what the live setup check found wrong with it.
 */
export function SetupChecklist({ workspaceId }: { workspaceId: string }) {
  const setup = useSetupSteps(workspaceId);
  if (setup.loading) return <Skeleton className="h-96 w-full" />;
  const { steps, done } = setup;

  return (
    <Card>
      <CardContent className="space-y-4">
        <div className="space-y-2 px-4 pt-2">
          <div className="flex items-center justify-between gap-4">
            <p className="text-muted-foreground text-sm">
              <span className="font-semibold text-2xl text-foreground tabular-nums tracking-tight">
                {done}/{steps.length}
              </span>{" "}
              done
              {setup.complete && done < steps.length && " · the rest skipped"}
            </p>
            <Button
              size="sm"
              variant="outline"
              onClick={setup.recheck}
              disabled={setup.checking}
            >
              <RefreshCwIcon className={cn(setup.checking && "animate-spin")} />
              {setup.checking ? "Checking…" : "Check again"}
            </Button>
          </div>
          <div
            className="h-1.5 overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-label="Setup progress"
            aria-valuemin={0}
            aria-valuemax={steps.length}
            aria-valuenow={done}
          >
            <div
              className="h-full rounded-full bg-primary transition-all"
              style={{ width: `${(done / steps.length) * 100}%` }}
            />
          </div>
        </div>
        <ol className="divide-y">
          {steps.map((step, index) => (
            <StepRow
              key={step.id}
              step={step}
              number={index + 1}
              onSkip={() => setup.skip(step.id)}
              onUndo={() => setup.unskip(step.id)}
            />
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}
