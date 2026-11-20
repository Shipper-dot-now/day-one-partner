"use client";

import { ApiError, type Schemas } from "@dop/api-client";
import { revalidateLogic } from "@tanstack/react-form";
import { ExternalLinkIcon } from "lucide-react";
import { z } from "zod";
import { ConfirmAction } from "@/components/confirm-action";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { QueryReadError } from "@/components/query-read-error";
import { Badge } from "@/components/ui/badge";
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
import { useCanManage } from "@/components/workspace/queries";
import {
  useAutomaticPayouts,
  useConnectPayPal,
  useDisconnectPayPal,
  useSaveSchedule,
} from "./automatic-queries";

type Automatic = Schemas["AutomaticPayouts"];

const PayPalForm = z.object({
  clientId: z.string().trim().min(1, "Paste the app's client ID."),
  clientSecret: z.string().trim().min(1, "Paste the app's secret."),
});

function connectError(error: Error | null): string | null {
  if (!(error instanceof ApiError))
    return error ? "Couldn't reach PayPal. Try again in a moment." : null;
  const messages: Record<string, string> = {
    credentials_refused:
      "PayPal didn't accept those. Check you copied both, from an app in the right mode (sandbox or live).",
    payouts_not_enabled:
      "This app can't send Payouts. Turn on Payouts for the app in PayPal (PayPal may need to approve it first).",
  };
  return messages[error.message] ?? "Couldn't connect PayPal.";
}

function ConnectPayPal({
  workspaceId,
  paypal,
}: {
  workspaceId: string;
  paypal: Automatic["paypal"];
}) {
  const connect = useConnectPayPal(workspaceId);
  const form = useAppForm({
    defaultValues: { clientId: "", clientSecret: "" },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: PayPalForm },
    onSubmit: ({ value }) => submitWith(connect, value),
  });
  return (
    <div className="space-y-4">
      <ol className="list-decimal space-y-2 pl-5 text-sm">
        <li>
          In PayPal's developer dashboard, create a REST app
          {paypal.livemode ? " (Live)" : " (Sandbox)"} with <b>Payouts</b>{" "}
          turned on. Live Payouts need PayPal's approval first.
          <Button
            className="mt-2 flex w-fit"
            variant="outline"
            size="sm"
            nativeButton={false}
            render={
              <a href={paypal.createAppUrl} target="_blank" rel="noreferrer" />
            }
          >
            Open PayPal's developer dashboard
            <ExternalLinkIcon />
          </Button>
        </li>
        <li>Paste the app's client ID and secret here.</li>
      </ol>
      <form.AppForm>
        <form.Form className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <FormError error={connectError(connect.error)} />
          </div>
          <form.AppField name="clientId">
            {(field) => (
              <field.TextField label="Client ID" autoComplete="off" />
            )}
          </form.AppField>
          <form.AppField name="clientSecret">
            {(field) => (
              <field.TextField
                label="Secret"
                type="password"
                autoComplete="off"
              />
            )}
          </form.AppField>
          <div>
            <form.SubmitButton pendingLabel="Checking with PayPal…">
              Connect PayPal
            </form.SubmitButton>
          </div>
        </form.Form>
      </form.AppForm>
    </div>
  );
}

const DAYS = [
  { value: "off", label: "Off: I'll send payouts myself" },
  ...Array.from({ length: 28 }, (_, i) => ({
    value: String(i + 1),
    label: `On day ${i + 1} of each month`,
  })),
];

const ScheduleForm = z.object({ day: z.string() });

function Schedule({
  workspaceId,
  schedule,
}: {
  workspaceId: string;
  schedule: Automatic["schedule"];
}) {
  const save = useSaveSchedule(workspaceId);
  const form = useAppForm({
    defaultValues: { day: schedule ? String(schedule.dayOfMonth) : "off" },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: ScheduleForm },
    onSubmit: ({ value }) =>
      submitWith(save, value.day === "off" ? null : Number(value.day)),
  });
  return (
    <form.AppForm>
      <form.Form className="flex flex-wrap items-end gap-3">
        <form.AppField name="day">
          {(field) => (
            <field.SelectField
              label="Pay automatically"
              options={DAYS}
              className="w-72"
            />
          )}
        </form.AppField>
        <form.SubmitButton pendingLabel="Saving…">Save</form.SubmitButton>
        {schedule && (
          <p className="basis-full text-muted-foreground text-sm">
            Next run: {schedule.nextRunOn}. Everyone ready is put in a batch and
            their PayPal payouts are sent; others stay for you to pay.
          </p>
        )}
      </form.Form>
    </form.AppForm>
  );
}

/** Sending payouts through the company's own PayPal, now or monthly. */
export function AutomaticPayoutsCard({ workspaceId }: { workspaceId: string }) {
  const automatic = useAutomaticPayouts(workspaceId);
  const canManage = useCanManage(workspaceId);
  const disconnect = useDisconnectPayPal(workspaceId);
  if (automatic.isError && !automatic.data)
    return (
      <QueryReadError
        subject="automatic payouts"
        retry={() => void automatic.refetch()}
      />
    );
  if (!automatic.data) return <Skeleton className="h-40 w-full" />;
  const { available, paypal, schedule } = automatic.data;
  // Not offered on this install, and nothing connected from when it was.
  if (!available && !paypal.account) return null;
  const connected = paypal.account?.status === "active";
  return (
    <Card>
      <CardHeader>
        <CardTitle>Automatic payouts</CardTitle>
        <CardDescription>
          Send PayPal payouts from your own PayPal balance in one click, or
          every month. Money goes straight from your account to affiliates; we
          never hold it. Wise and bank payouts stay as files for now.
        </CardDescription>
        <CardAction>
          <Badge variant={connected ? "default" : "secondary"}>
            {connected ? "PayPal connected" : "Not connected"}
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-6">
        {paypal.account?.revocationReason === "credentials_rejected" && (
          <p className="text-destructive text-sm">
            PayPal stopped accepting the app's credentials. Connect it again to
            keep sending.
          </p>
        )}
        {canManage && !connected && (
          <ConnectPayPal workspaceId={workspaceId} paypal={paypal} />
        )}
        {canManage && connected && (
          <>
            <Schedule workspaceId={workspaceId} schedule={schedule} />
            <ConfirmAction
              label="Disconnect PayPal"
              title="Disconnect PayPal?"
              description="Payouts stop being sent from your PayPal and we delete our copy of the app's credentials. Payouts already sent settle once you connect the same PayPal app again; or check PayPal and settle each by hand."
              confirmLabel="Disconnect"
              pending={disconnect.isPending}
              onConfirm={(close) =>
                disconnect.mutate(undefined, { onSuccess: close })
              }
            />
          </>
        )}
      </CardContent>
    </Card>
  );
}
