"use client";

import { CheckIcon, ChevronRightIcon } from "lucide-react";
import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { useSetupCheck, useStripeConnection, useWorkspace } from "./queries";

type Step = { title: string; description: string; href: string; done: boolean };

function StepRow({ step, number }: { step: Step; number: number }) {
  return (
    <Link
      href={step.href}
      className="group flex items-center gap-4 rounded-lg p-4 transition-colors hover:bg-muted/60"
    >
      <span
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-full font-semibold text-sm tabular-nums",
          step.done
            ? "bg-primary text-primary-foreground"
            : "bg-muted text-foreground",
        )}
      >
        {step.done ? <CheckIcon className="size-4" /> : number}
      </span>
      <span className="flex-1 space-y-0.5">
        <span
          className={cn(
            "block font-medium",
            step.done && "text-muted-foreground line-through",
          )}
        >
          {step.title}
        </span>
        <span className="block text-muted-foreground text-sm">
          {step.description}
        </span>
      </span>
      <ChevronRightIcon className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
    </Link>
  );
}

/** The three things a company does before launching its program. */
export function SetupChecklist({ workspaceId }: { workspaceId: string }) {
  const connection = useStripeConnection(workspaceId).data?.connection;
  const { data: workspace } = useWorkspace(workspaceId);
  const tracking = useSetupCheck(workspaceId).data?.checks.find(
    (check) => check.id === "tracking_script",
  );
  const base = `/workspaces/${workspaceId}`;
  const teamInvited =
    (workspace?.members.length ?? 0) > 1 ||
    (workspace?.invitations.some((i) => i.status === "pending") ?? false);

  const steps: Step[] = [
    {
      title: "Connect Stripe",
      description: "So every sale and refund is tracked automatically.",
      href: `${base}/settings/stripe`,
      done: connection?.status === "active",
    },
    {
      title: "Add the tracking script to your site",
      description:
        "One line in your site's <head> remembers who referred each visitor.",
      href: `${base}/tracking`,
      done: tracking !== undefined && tracking.status !== "fail",
    },
    {
      title: "Invite your team",
      description: "Bring in teammates to manage the program with you.",
      href: `${base}/team`,
      done: teamInvited,
    },
  ];
  const completed = steps.filter((step) => step.done).length;

  return (
    <Card>
      <CardContent className="space-y-4">
        <div className="space-y-2 px-4 pt-2">
          <p className="text-muted-foreground text-sm">
            <span className="font-semibold text-2xl text-foreground tabular-nums tracking-tight">
              {completed}/{steps.length}
            </span>{" "}
            done
          </p>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary transition-all"
              style={{ width: `${(completed / steps.length) * 100}%` }}
            />
          </div>
        </div>
        <div className="divide-y">
          {steps.map((step, index) => (
            <StepRow key={step.title} step={step} number={index + 1} />
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
