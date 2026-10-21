"use client";

import { pageReferralLink, slugify } from "@dop/core";
import { useId, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ShareLink } from "./share-link";

const problems = {
  invalid_url: "That doesn't look like a web address.",
  other_site: "Links can only point to this company's website.",
};

/** "ada-pricing" for /pricing, so each page's QR code saves under its own name. */
function qrFileName(code: string, url: string): string {
  const page = slugify(new URL(url).pathname, 40);
  return page ? `${code}-${page}` : code;
}

/** Which code page links carry, when the affiliate has more than one. */
function CodePicker({
  codes,
  value,
  onChange,
}: {
  codes: string[];
  value: string;
  onChange: (code: string) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <Label htmlFor={id} className="text-muted-foreground text-xs">
        Code
      </Label>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-8 rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {codes.map((code) => (
          <option key={code} value={code}>
            {code}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Builds a referral link to any page of the company's site. */
export function LinkBuilder({
  websiteUrl,
  codes,
}: {
  websiteUrl: string;
  /** The affiliate's codes, their first (default) link first. */
  codes: [string, ...string[]];
}) {
  const id = useId();
  const [target, setTarget] = useState("");
  const [code, setCode] = useState(codes[0]);
  const link = target.trim()
    ? pageReferralLink({ websiteUrl, target, code })
    : null;
  const { host: site, origin } = new URL(websiteUrl);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label htmlFor={id}>Link to a specific page</Label>
        {codes.length > 1 && (
          <CodePicker codes={codes} value={code} onChange={setCode} />
        )}
      </div>
      <Input
        id={id}
        value={target}
        onChange={(event) => setTarget(event.target.value)}
        placeholder={`e.g. ${origin}/pricing`}
        aria-invalid={link?.ok === false}
        aria-describedby={`${id}-hint`}
      />
      <p id={`${id}-hint`} className="text-muted-foreground text-xs">
        {link?.ok === false
          ? problems[link.reason]
          : `Want to send people to a particular page? Paste its address from ${site} and we'll make your referral link for it.`}
      </p>
      {link?.ok && (
        <ShareLink url={link.url} fileName={qrFileName(code, link.url)} />
      )}
    </div>
  );
}
