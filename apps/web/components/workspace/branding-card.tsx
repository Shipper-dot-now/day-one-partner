"use client";

import { ApiError, dataOrThrow, type Schemas } from "@dop/api-client";
import { MAX_LOGO_BYTES, parseBrandColor } from "@dop/core";
import { revalidateLogic } from "@tanstack/react-form";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ChangeEvent, useRef, useState } from "react";
import { z } from "zod";
import { SavedMessage, SettingsCard } from "@/components/account/settings-card";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { CompanyMark } from "@/components/site/company-brand";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { useCanManage } from "./queries";

type Brand = Schemas["Brand"];
type Changes = { color?: string | null; logo?: string | null };

const path = "/v1/workspaces/{workspaceId}/brand";
const brandKey = (workspaceId: string) => ["brand", workspaceId] as const;

const REFUSALS: Record<string, string> = {
  invalid_logo: "Use a PNG, JPG or WebP image.",
  logo_too_large: "That image is too large. Use one under 200 KB.",
  invalid_color: "Use a hex colour, such as #0a2a66.",
};

/** The refusal's message in place of the API's error code. */
function explained(error: Error | null): Error | string | null {
  if (!(error instanceof ApiError)) return error;
  return REFUSALS[error.message] ?? error;
}

function useSaveBrand(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (changes: Changes) =>
      dataOrThrow(
        api.PUT(path, { params: { path: { workspaceId } }, body: changes }),
      ),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: brandKey(workspaceId) }),
  });
}

/** A file's contents as base64, without the `data:` prefix. */
function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Couldn't read that file."));
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.readAsDataURL(file);
  });
}

function Logo({
  workspaceId,
  name,
  brand,
}: {
  workspaceId: string;
  name: string;
  brand: Brand;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const save = useSaveBrand(workspaceId);

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    // Let the same file be chosen again after a refusal.
    event.target.value = "";
    if (!file) return;
    if (file.size > MAX_LOGO_BYTES) {
      setProblem(REFUSALS.logo_too_large ?? null);
      return;
    }
    setProblem(null);
    save.mutate({ logo: await readBase64(file) });
  }

  return (
    <div className="flex flex-col items-start gap-3">
      <p className="font-medium text-sm">Logo</p>
      <FormError error={problem ?? explained(save.error)} />
      {brand.logoUrl ? (
        <div className="rounded-lg border bg-muted/50 p-4">
          <CompanyMark name={name} brand={brand} />
        </div>
      ) : (
        <p className="text-muted-foreground text-sm">
          No logo yet. Your company name is shown instead.
        </p>
      )}
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="sr-only"
        aria-label="Logo file"
        onChange={(event) => void choose(event)}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={save.isPending}
          onClick={() => input.current?.click()}
        >
          {save.isPending ? "Saving…" : "Upload logo"}
        </Button>
        {brand.logoUrl && (
          <Button
            size="sm"
            variant="ghost"
            disabled={save.isPending}
            onClick={() => save.mutate({ logo: null })}
          >
            Remove logo
          </Button>
        )}
      </div>
      <p className="text-muted-foreground text-xs">
        PNG, JPG or WebP, up to 200 KB.
      </p>
    </div>
  );
}

const schema = z.object({
  color: z
    .string()
    .trim()
    .refine(
      (value) => value === "" || parseBrandColor(value) !== null,
      "Use a hex colour, such as #0a2a66.",
    ),
});

function Color({ workspaceId, brand }: { workspaceId: string; brand: Brand }) {
  const save = useSaveBrand(workspaceId);
  const form = useAppForm({
    defaultValues: { color: brand.color ?? "" },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: schema },
    onSubmit: ({ value }) =>
      submitWith(save, { color: value.color.trim() || null }),
  });
  return (
    <form.AppForm>
      <form.Form className="flex flex-col items-start gap-4">
        <FormError error={explained(save.error)} />
        <form.AppField name="color">
          {(field) => (
            <field.TextField
              label="Button colour"
              placeholder="#0a2a66"
              description="A hex colour for the buttons on your sign-up page. Leave empty to use ours."
              autoComplete="off"
            />
          )}
        </form.AppField>
        <form.SubmitButton pendingLabel="Saving…">
          Save colour
        </form.SubmitButton>
        {save.isSuccess && <SavedMessage>Colour saved.</SavedMessage>}
      </form.Form>
    </form.AppForm>
  );
}

/**
 * The company's logo and colour for its sign-up pages. Hidden from
 * members, who can't change it.
 */
export function BrandingCard({
  workspaceId,
  name,
}: {
  workspaceId: string;
  name: string;
}) {
  const canManage = useCanManage(workspaceId);
  const { data } = useQuery({
    queryKey: brandKey(workspaceId),
    queryFn: ({ signal }) =>
      dataOrThrow(api.GET(path, { params: { path: { workspaceId } }, signal })),
  });
  if (!data || !canManage) return null;
  return (
    <SettingsCard
      title="Branding"
      description="Your logo and colour on your affiliate sign-up page."
    >
      <div className="flex flex-col gap-8">
        <Logo workspaceId={workspaceId} name={name} brand={data} />
        {/* Not keyed by the colour: a save would remount it and drop its
            "saved" message. It starts from the colour this card loaded. */}
        <Color workspaceId={workspaceId} brand={data} />
      </div>
    </SettingsCard>
  );
}
