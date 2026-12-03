"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useFreeWorkspace, useSetFreeWorkspace } from "./queries";

/**
 * Exempts this one workspace from billing: no fee, no warnings, never
 * locked or paused. Staff only.
 */
export function FreeWorkspaceCard({ workspaceId }: { workspaceId: string }) {
  const { data } = useFreeWorkspace(workspaceId);
  const save = useSetFreeWorkspace(workspaceId);
  if (!data) return <Skeleton className="h-28 w-full" />;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <h2>{data.name}</h2>
          {data.free && <Badge>Free</Badge>}
        </CardTitle>
        <CardDescription>
          {data.free
            ? "This workspace is free: it's never charged, warned or locked."
            : "Billed like every workspace. Make it free to never charge it."}
        </CardDescription>
        <CardAction>
          <Button
            variant={data.free ? "outline" : "default"}
            disabled={save.isPending}
            onClick={() => save.mutate(!data.free)}
          >
            {data.free ? "Bill it again" : "Make free"}
          </Button>
        </CardAction>
      </CardHeader>
    </Card>
  );
}
