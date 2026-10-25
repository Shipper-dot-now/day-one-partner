"use client";

import { KeyRoundIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { CodeBlock } from "@/components/code-block";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useRotateSecret } from "./queries";

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

/** Rotating breaks the company's live setup, so it asks first. */
function RotateButton({
  busy,
  onConfirm,
}: {
  busy: boolean;
  onConfirm: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger render={<Button variant="outline" size="sm" />}>
        Replace secret
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Replace the embed secret?</AlertDialogTitle>
          <AlertDialogDescription>
            The refer-a-friend page in your app stops working until your server
            signs tokens with the new secret. Do this if the old one may have
            leaked.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep the current one</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={busy}
            onClick={() => {
              onConfirm();
              setOpen(false);
            }}
          >
            Replace
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** The secret the company's server signs customer tokens with. */
export function SecretCard({
  workspaceId,
  programId,
  createdAt,
}: {
  workspaceId: string;
  programId: string;
  createdAt: string | null;
}) {
  const [secret, setSecret] = useState<string | null>(null);
  const rotate = useRotateSecret({ workspaceId, programId });
  const create = () =>
    rotate.mutate(undefined, {
      onSuccess: setSecret,
      onError: () => toast.error("Couldn't create the secret. Try again."),
    });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <KeyRoundIcon className="size-4" />
          Embed secret
        </CardTitle>
        <CardDescription>
          {createdAt
            ? `Created ${dateFormat.format(new Date(createdAt))}. Keep it on your server only, like a password.`
            : "Your server signs each customer's token with it, so nobody can pretend to be one of your customers."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {secret && (
          <Alert>
            <AlertTitle>Copy it now: you won't see it again</AlertTitle>
            <AlertDescription className="w-full">
              Save it in your server's settings as DOP_EMBED_SECRET.
              <div className="mt-3 w-full">
                <CodeBlock code={secret} />
              </div>
            </AlertDescription>
          </Alert>
        )}
        {createdAt ? (
          <RotateButton busy={rotate.isPending} onConfirm={create} />
        ) : (
          <Button size="sm" disabled={rotate.isPending} onClick={create}>
            {rotate.isPending ? "Creating…" : "Create secret"}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
