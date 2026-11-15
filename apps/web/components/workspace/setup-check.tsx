"use client";

import type { Schemas } from "@dop/api-client";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  CircleXIcon,
  RefreshCwIcon,
} from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useSetupCheck } from "./queries";

type SetupCheck = Schemas["SetupCheck"];

const icons: Record<SetupCheck["status"], React.ReactNode> = {
  pass: <CircleCheckIcon className="size-5 text-emerald-600" />,
  warn: <CircleAlertIcon className="size-5 text-amber-500" />,
  fail: <CircleXIcon className="size-5 text-destructive" />,
};

/** Where each fix happens, relative to the workspace. */
const fixes: Record<
  NonNullable<SetupCheck["fix"]>,
  { label: string; path: string }
> = {
  create_program: { label: "Create a program", path: "/program" },
  add_script: { label: "Get the script", path: "/tracking" },
  connect_stripe: { label: "Connect payments", path: "/settings/stripe" },
  replace_key: { label: "Replace the key", path: "/settings/stripe" },
  connect_payments: { label: "Connect payments", path: "/settings/stripe" },
  replace_provider_key: {
    label: "Replace the key",
    path: "/settings/stripe",
  },
  test_purchase: { label: "Checkout setup", path: "/tracking" },
  test_link: { label: "Find a promoter link", path: "/affiliates" },
};

function CheckRow({ check, base }: { check: SetupCheck; base: string }) {
  const fix = check.fix ? fixes[check.fix] : null;
  return (
    <li className="flex items-start gap-3 py-3">
      <span className="mt-0.5 shrink-0">{icons[check.status]}</span>
      <div className="flex-1 space-y-0.5">
        <p className="font-medium">{check.title}</p>
        <p className="text-muted-foreground text-sm">{check.detail}</p>
      </div>
      {fix && check.status !== "pass" && (
        <Button
          size="sm"
          variant="outline"
          nativeButton={false}
          render={<Link href={`${base}${fix.path}`} />}
        >
          {fix.label}
        </Button>
      )}
    </li>
  );
}

function Summary({ checks }: { checks: SetupCheck[] }) {
  const failed = checks.filter((c) => c.status === "fail").length;
  const warned = checks.filter((c) => c.status === "warn").length;
  if (failed > 0) {
    return `${failed} thing${failed === 1 ? "" : "s"} to fix before promoters can earn.`;
  }
  if (warned > 0) return "Working, with a few things worth a look.";
  return "Everything works. Promoters' sales will be tracked.";
}

/** One click to see whether tracking and payments work, and what to fix. */
export function SetupCheckCard({ workspaceId }: { workspaceId: string }) {
  const { data, isPending, isFetching, isError, refetch } =
    useSetupCheck(workspaceId);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Check my setup</CardTitle>
        <CardDescription>
          {data ? (
            <Summary checks={data.checks} />
          ) : (
            "Tests your tracking script and payments connection."
          )}
        </CardDescription>
        <CardAction>
          <Button
            size="sm"
            onClick={() => void refetch()}
            disabled={isFetching}
          >
            <RefreshCwIcon className={cn(isFetching && "animate-spin")} />
            {isFetching ? "Checking…" : "Check again"}
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        {isPending && <Skeleton className="h-40 w-full" />}
        {isError && (
          <p className="text-destructive text-sm">
            The check couldn't run. Try again in a moment.
          </p>
        )}
        {data && (
          <ul className="divide-y">
            {data.checks.map((check) => (
              <CheckRow
                key={check.id}
                check={check}
                base={`/workspaces/${workspaceId}`}
              />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
