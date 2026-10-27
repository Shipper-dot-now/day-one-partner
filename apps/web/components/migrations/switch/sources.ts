import type { Schemas } from "@dop/api-client";

export type Source = Schemas["MigrationConnectorCreate"]["source"];

/**
 * What each old platform costs and where its key lives. Prices are the
 * cheapest public plan in whole US dollars, so every amount shown from them
 * carries a "+": the customer may be on a bigger plan.
 */
export const sources: Record<
  Source,
  {
    name: string;
    monthlyFrom: number;
    keyLabel: string;
    where: string;
    settingsUrl: string;
  }
> = {
  tolt: {
    name: "Tolt",
    monthlyFrom: 99,
    keyLabel: "API key",
    where: "Settings → Integrations → Tolt API.",
    settingsUrl: "https://app.tolt.io",
  },
  rewardful: {
    name: "Rewardful",
    monthlyFrom: 49,
    keyLabel: "API secret",
    where: "Company settings, near the bottom.",
    settingsUrl: "https://app.getrewardful.com/company/edit",
  },
  firstpromoter: {
    name: "FirstPromoter",
    monthlyFrom: 49,
    keyLabel: "API key",
    where:
      "Settings → Integrations → Manage API Keys. Use a v2 key created by a Super Admin or Admin Plus, plus its Account ID.",
    settingsUrl: "https://app.firstpromoter.com",
  },
  dub: {
    name: "Dub",
    monthlyFrom: 90,
    keyLabel: "API key",
    where: "Workspace settings → API keys, read access.",
    settingsUrl: "https://app.dub.co",
  },
};

export const sourceIds = Object.keys(sources) as Source[];

/** Our flat monthly price once a workspace is past the free limit. May change. */
export const ourMonthlyPrice = 49;

export function isSource(value: string | null): value is Source {
  return value !== null && Object.hasOwn(sources, value);
}

/** Whole dollars the customer keeps each month by moving to us. */
export function monthlySaving(source: Source, overLimit: boolean): number {
  const theirs = sources[source].monthlyFrom;
  return Math.max(0, overLimit ? theirs - ourMonthlyPrice : theirs);
}

/** "$1,188+": a rival-derived amount is a floor, never exact. */
export function usdFrom(dollars: number): string {
  return `${usd(dollars)}+`;
}

export function usd(dollars: number): string {
  return `$${Math.round(dollars).toLocaleString("en-US")}`;
}
