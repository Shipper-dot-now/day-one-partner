"use client";

import { dataOrThrow, type Schemas } from "@dop/api-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { queryKeys } from "./queries";

/** What's left to do in Stripe, since we can't reach into their account. */
const cleanUp: Record<Schemas["StripeConnection"]["method"], string> = {
  app: "To remove the app completely, uninstall it in Stripe under Settings → Installed apps.",
  restricted_key:
    "Also delete the key in Stripe under Developers → API keys, so it can't be used again.",
};

/** Ends the workspace's Stripe connection, after asking first. */
export function DisconnectStripe({
  workspaceId,
  method,
}: {
  workspaceId: string;
  method: Schemas["StripeConnection"]["method"];
}) {
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const disconnect = useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.DELETE("/v1/workspaces/{workspaceId}/stripe", {
          params: { path: { workspaceId } },
        }),
      ),
    onSuccess: async () => {
      setOpen(false);
      toast.success("Stripe disconnected");
      await queryClient.invalidateQueries({
        queryKey: queryKeys.stripe(workspaceId),
      });
    },
    onError: () => toast.error("Couldn't disconnect Stripe. Try again."),
  });

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger render={<Button variant="outline" size="sm" />}>
        Disconnect
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Disconnect Stripe?</AlertDialogTitle>
          <AlertDialogDescription>
            New sales stop being tracked and we delete our copy of your{" "}
            {method === "app" ? "app access" : "key"}. Commissions already
            recorded stay. {cleanUp[method]}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep connected</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={disconnect.isPending}
            onClick={() => disconnect.mutate()}
          >
            {disconnect.isPending ? "Disconnecting…" : "Disconnect"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
